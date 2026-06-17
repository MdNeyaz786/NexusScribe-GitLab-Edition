import { createClient } from "@supabase/supabase-js"
import * as cheerio from "cheerio"
import { GoogleGenerativeAI } from "@google/generative-ai"

export interface Env {
    SUPABASE_URL: string
    SUPABASE_SERVICE_KEY: string
}

import { NextResponse } from "next/server";

export async function GET(request: Request) {
    const env: Env = {
        SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "",
        SUPABASE_SERVICE_KEY: process.env.SUPABASE_SERVICE_KEY || ""
    };

    // Run in the background (floating promises)
    processJobs(env).catch(console.error);
    cleanupOldData(env).catch(console.error);

    return NextResponse.json({ success: true, message: "Processing jobs started" });
}

async function cleanupOldData(env: Env) {
    try {
        const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
        const thirtyDaysAgo = new Date()
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
        const cutoff = thirtyDaysAgo.toISOString()

        const { count: jobsCount, error: jErr } = await supabase
            .from("seo_jobs")
            .delete({ count: 'exact' })
            .eq("status", "completed")
            .lt("created_at", cutoff)

        if (jErr) console.error("[Cleanup] Jobs delete error:", jErr.message)
        else if (jobsCount && jobsCount > 0) console.log(`[Cleanup] Deleted ${jobsCount} old completed jobs.`)

        const { count: campCount, error: cErr } = await supabase
            .from("seo_campaigns")
            .delete({ count: 'exact' })
            .lt("created_at", cutoff)

        if (cErr) console.error("[Cleanup] Campaigns delete error:", cErr.message)
        else if (campCount && campCount > 0) console.log(`[Cleanup] Deleted ${campCount} old campaigns.`)
    } catch (e: any) {
        console.error("[Cleanup] Error:", e.message)
    }
}

async function processJobs(env: Env) {
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)

    // Only pick jobs that are pending AND whose publish_date has arrived (or is unset)
    const nowIso = new Date().toISOString()

    const { data: jobs, error } = await supabase
        .from("seo_jobs")
        .select("*, seo_campaigns(*)")
        .eq("status", "pending")
        .lt("retry_count", 3)
        .or(`publish_date.is.null,publish_date.lte.${nowIso}`)
        .limit(10)

    if (error || !jobs || jobs.length === 0) return

    // ANTI-RACE CONDITION FIX: Lock jobs immediately before processing
    const jobIds = jobs.map(j => j.id)
    await supabase.from("seo_jobs").update({ status: "processing" }).in("id", jobIds)

    const promises = jobs.map(job => processSingleJob(job, supabase))
    await Promise.allSettled(promises)
}

// ---------------------------------------------------------------------------
// Model Definitions
// ---------------------------------------------------------------------------

const FREE_MODELS = ["gemini-2.5-flash", "gemini-1.5-flash-latest", "gemini-1.5-flash"] as const
const PAID_MODELS = ["gemini-1.5-pro", "gemini-2.5-pro", "gemini-2.5-flash", "gemini-1.5-flash-latest"] as const

type ModelList = readonly string[]

// ---------------------------------------------------------------------------
// AI Generation with Model Fallback
// ---------------------------------------------------------------------------

/**
 * Maps a raw Gemini error into a short, user-friendly message.
 * Never exposes stack traces or raw SDK messages.
 */
function friendlyError(err: any): string {
    const msg: string = (err?.message || err?.toString() || "").toLowerCase()
    if (msg.includes("404") || msg.includes("not found") || msg.includes("model") && msg.includes("not support")) {
        return "Model not available — no supported model responded."
    }
    if (msg.includes("429") || msg.includes("quota") || msg.includes("rate")) {
        return "Daily limit exceeded — all API quota exhausted. Try again tomorrow or add a paid key."
    }
    if (msg.includes("403") || msg.includes("permission") || msg.includes("billing")) {
        return "Access denied — billing may not be enabled on this Google Cloud project."
    }
    if (msg.includes("400")) {
        return "Invalid request sent to Gemini API. Check your API key format."
    }
    return "Content generation failed after exhausting all available models and keys."
}

/**
 * Whether a Gemini error is retryable with the next model.
 * 404 = model not available, 429 = quota, 403 = billing/permission.
 * All three are worth trying the next model; anything else (400, network) is not.
 */
function isRetryableError(err: any): boolean {
    const msg: string = (err?.message || err?.toString() || "").toLowerCase()
    return msg.includes("404") || msg.includes("429") || msg.includes("403") || msg.includes("quota") || msg.includes("rate")
}

/**
 * Tries to generate content using a single API key across its model list.
 * Returns the generated text, or throws if all models fail.
 */
async function generateWithKey(
    apiKey: string,
    models: ModelList,
    prompt: string,
    label: string
): Promise<string> {
    let lastErr: any = null
    for (const modelName of models) {
        try {
            console.log(`[AI] Trying ${label} → model: ${modelName}`)
            const genAI = new GoogleGenerativeAI(apiKey)
            const model = genAI.getGenerativeModel({ model: modelName })
            const res = await model.generateContent(prompt)
            const text = res.response.text().trim()
            console.log(`[AI] ✅ ${label} / ${modelName} succeeded (${text.length} chars)`)
            return text
        } catch (err: any) {
            console.warn(`[AI] ⚠ ${label} / ${modelName} failed: ${err?.message ?? err}`)
            lastErr = err
            if (!isRetryableError(err)) {
                // Non-retryable (e.g. 400 bad request) — no point trying next model
                throw err
            }
        }
    }
    throw lastErr
}

/**
 * Main AI generation dispatcher.
 * Tries Key 1 across its model list, then falls back to Key 2 (if configured).
 * Returns { text, errorDetails } where errorDetails is null on success.
 */
async function generateContent(
    settings: any,
    prompt: string
): Promise<{ text: string | null; errorDetails: string | null }> {
    const key1 = settings.gemini_key_1 as string | undefined
    const isPaid1 = settings.is_key_1_paid as boolean
    const key2 = settings.gemini_key_2 as string | undefined
    const isPaid2 = settings.is_key_2_paid as boolean

    const models1: ModelList = isPaid1 ? PAID_MODELS : FREE_MODELS
    const models2: ModelList = isPaid2 ? PAID_MODELS : FREE_MODELS

    // ── Key 1 ──────────────────────────────────────────────────────────────
    if (key1) {
        try {
            const text = await generateWithKey(key1, models1, prompt, "Key1")
            return { text, errorDetails: null }
        } catch (err) {
            console.error("[AI] Key 1 exhausted all models:", err)
        }
    }

    // ── Key 2 Fallback ─────────────────────────────────────────────────────
    if (key2) {
        try {
            console.log("[AI] 🔁 Falling back to Key 2")
            const text = await generateWithKey(key2, models2, prompt, "Key2")
            return { text, errorDetails: null }
        } catch (err) {
            console.error("[AI] Key 2 also exhausted all models:", err)
            return { text: null, errorDetails: friendlyError(err) }
        }
    }

    return {
        text: null,
        errorDetails: key1
            ? friendlyError(new Error("all models failed"))
            : "No Gemini API key configured. Please add at least one key in Settings."
    }
}

// ---------------------------------------------------------------------------
// Main Job Processor
// ---------------------------------------------------------------------------

async function processSingleJob(job: any, supabase: any) {
    console.log(`\n=============================================`);
    console.log(`[DEBUG: processSingleJob] 🚀 STARTING JOB ID: ${job.id} | STEP: ${job.current_step || 1}`);
    console.log(`=============================================\n`);

    const startTime = Date.now();
    const MAX_EXECUTION_TIME = 20000; // 20 seconds cutoff to be safe within 30s limit

    let currentStep = job.current_step || 1;
    let statePayload = typeof job.state_payload === "string" ? JSON.parse(job.state_payload) : (job.state_payload || {});

    // ── Guard: Credentials & Setup ──────────────────────────────────────────────
    const campaign = job.seo_campaigns || {};
    const userSettingsData = await supabase.from("seo_settings").select("*").eq("user_id", job.user_id).single();
    const settings = userSettingsData.data;

    const targetPlatform = job.target_platform || "Notion";
    if (targetPlatform === "WordPress" && (!settings?.wp_url || !settings?.wp_username || !settings?.wp_app_password)) {
        await supabase.from("seo_jobs").update({ status: "error", error_details: "Missing WordPress credentials" }).eq("id", job.id);
        return;
    }
    if (targetPlatform === "Notion" && (!settings?.notion_api_key || !settings?.notion_database_id)) {
        await supabase.from("seo_jobs").update({ status: "error", error_details: "Missing Notion credentials" }).eq("id", job.id);
        return;
    }
    if (!settings?.gemini_key_1) {
        await supabase.from("seo_jobs").update({ status: "error", error_details: "No Gemini Key configured" }).eq("id", job.id);
        return;
    }

    // Mark as running
    const { error: runErr } = await supabase.from("seo_jobs").update({ status: "running" }).eq("id", job.id);
    if (runErr) throw new Error(`Failed to set running: ${runErr.message}`);

    try {
        while (currentStep <= 5) {
            // Cutoff check for graceful pause
            if (Date.now() - startTime > MAX_EXECUTION_TIME) {
                console.log(`[Worker] ⏳ 20s cutoff reached. Pausing Job ${job.id} at Step ${currentStep}`);
                const { error: pauseErr } = await supabase.from("seo_jobs").update({
                    status: "pending",
                    current_step: currentStep,
                    state_payload: statePayload
                }).eq("id", job.id);
                if (pauseErr) throw new Error(`Failed to pause job: ${pauseErr.message}`);
                return; // Graceful exit, will resume next cron
            }

            console.log(`[Worker | Job ${job.id}] Executing Step ${currentStep}...`);

            if (currentStep === 1) {
                // ── STEP 1: SCRAPE DATA ──
                let parsedPayload: any = null;
                try { parsedPayload = JSON.parse(job.custom_description || "{}"); } catch { }

                let activeUrls: string[] = [];
                let activeFeatures: string[] = [];
                let pageContext = "";
                let customDescription = "";

                if (parsedPayload && parsedPayload.strategy === "separate") {
                    const activeUrl = parsedPayload.url;
                    if (activeUrl) activeUrls.push(activeUrl);
                    activeFeatures = parsedPayload.features || [];
                    customDescription = (parsedPayload.desc || "").trim();

                    const scrapedText = await scrapeUrl(activeUrl);
                    if (customDescription) {
                        pageContext = customDescription;
                        if (scrapedText) pageContext += `\n\nAdditional context from the page: ${scrapedText.substring(0, 1000)}`;
                    } else if (scrapedText) {
                        pageContext = scrapedText;
                    } else {
                        pageContext = `Service/product page at ${activeUrl}. Features: ${activeFeatures.join(", ")}.`;
                    }
                } else if (parsedPayload && parsedPayload.strategy === "merge") {
                    const pages = parsedPayload.pages || [];
                    const contexts: string[] = [];
                    for (let i = 0; i < pages.length; i++) {
                        const p = pages[i];
                        if (p.url) activeUrls.push(p.url);
                        if (p.features) activeFeatures.push(...p.features);

                        let ctx = `--- Page ${i + 1} ---`;
                        if (p.url) ctx += `\nURL: ${p.url}`;
                        if (p.desc) ctx += `\nDescription: ${p.desc}`;
                        if (p.features && p.features.length > 0) ctx += `\nFeatures/Products: ${p.features.join(", ")}`;

                        const scrapedText = await scrapeUrl(p.url);
                        if (scrapedText) ctx += `\nScraped Content: ${scrapedText.substring(0, 1000)}`;
                        contexts.push(ctx);
                    }
                    pageContext = contexts.join("\n\n");
                    activeFeatures = Array.from(new Set(activeFeatures));
                } else {
                    const targetPages = campaign.target_pages || [];
                    const activeTarget = targetPages[campaign.current_link_index || 0] || {};
                    const activeUrl = activeTarget.page_url;
                    if (activeUrl) activeUrls.push(activeUrl);
                    activeFeatures = activeTarget.products_or_features || [];
                    customDescription = (job.custom_description || activeTarget.custom_description || "").trim();
                    const scrapedText = await scrapeUrl(activeUrl);
                    if (customDescription) {
                        pageContext = customDescription;
                        if (scrapedText) pageContext += `\n\nAdditional context from the page: ${scrapedText.substring(0, 1000)}`;
                    } else if (scrapedText) {
                        pageContext = scrapedText;
                    } else {
                        pageContext = `Service/product page at ${activeUrl}. Features: ${activeFeatures.join(", ")}.`;
                    }
                }

                statePayload.pageContext = pageContext;
                statePayload.activeUrls = activeUrls;
                statePayload.activeFeatures = activeFeatures;
                statePayload.customDescription = customDescription;

                currentStep = 2;
                const { error: step1Err } = await supabase.from("seo_jobs").update({ current_step: currentStep, state_payload: statePayload }).eq("id", job.id);
                if (step1Err) throw new Error(`Failed to update step 1: ${step1Err.message}`);
            }
            else if (currentStep === 2) {
                // ── STEP 2: KEYWORDS & PROMPT SETUP ──
                const baseKeyword = (job.target_keyword || "").trim() || statePayload.activeFeatures?.join(" ") || "general seo article";
                const paaQuestions = mockFetchPAA(baseKeyword);

                statePayload.baseKeyword = baseKeyword;
                statePayload.paaQuestions = paaQuestions;

                currentStep = 3;
                const { error: step2Err } = await supabase.from("seo_jobs").update({ current_step: currentStep, state_payload: statePayload }).eq("id", job.id);
                if (step2Err) throw new Error(`Failed to update step 2: ${step2Err.message}`);
            }
            else if (currentStep === 3) {
                // ── STEP 3: FETCH IMAGES (PEXELS) ──
                const pexelsImages = await fetchPexelsImages(settings.pexels_api_key, statePayload.baseKeyword, statePayload.customDescription);
                statePayload.pexelsImages = pexelsImages;

                currentStep = 4;
                const { error: step3Err } = await supabase.from("seo_jobs").update({ current_step: currentStep, state_payload: statePayload }).eq("id", job.id);
                if (step3Err) throw new Error(`Failed to update step 3: ${step3Err.message}`);
            }
            else if (currentStep === 4) {
                // ── STEP 4: WRITE BLOG (GEMINI) ──
                const globalLinks = campaign.global_links || [];
                const hasGlobalLinks = globalLinks.length > 0;
                const templateType = job.template_type || "standard";
                const toneOfVoice = job.tone_of_voice || "professional";
                const isGlobal = !!job.is_global;
                const audienceClause = isGlobal
                    ? "Target a GLOBAL WORLDWIDE AUDIENCE. Avoid city-specific, state-specific, or country-specific terminology. Write for an international reader."
                    : `Target readers specifically in: ${campaign.location || "the target location"}. Use location-relevant phrasing naturally.`;

                const toneClause = (<Record<string, string>>{
                    professional: "Write in a clear, authoritative, and professional tone. Use formal but accessible language.",
                    friendly: "Write in a warm, friendly, and conversational tone. Speak directly to the reader as if having a helpful conversation.",
                    urgent: "Write in an urgent, persuasive, and compelling tone. Use action-oriented language that motivates the reader to act immediately.",
                    humorous: "Write in a light-hearted, witty, and humorous tone. Keep it engaging and fun while still being informative.",
                })[toneOfVoice] ?? "Write in a clear, authoritative, and professional tone.";

                const templateInstruction = getTemplatePrompt(templateType);
                const pexelsImages = statePayload.pexelsImages || [];

                let imageInstruction = "";
                if (pexelsImages.length >= 3) {
                    imageInstruction = `IMAGE PLACEMENT (MANDATORY):
If images are provided, you MUST place Image 1 exactly after the first <h2> tag. You MUST place Image 2 exactly after the next two paragraphs following Image 1. DO NOT place them together.
You have been provided 2 real photos for the article body. You MUST place them using <img> tags exactly as follows:
1. Exactly after the first <h2> tag:
   <img src="${pexelsImages[1]}" alt="in-content image 1" />
2. After the next two paragraphs following Image 1:
   <img src="${pexelsImages[2]}" alt="in-content image 2" />
Do NOT alter the URLs. Use them exactly as provided. DO NOT place any images at the very beginning of the article.`;
                } else if (pexelsImages.length === 2) {
                    imageInstruction = `IMAGE PLACEMENT (MANDATORY):
If images are provided, you MUST place Image 1 exactly after the first <h2> tag.
You have been provided 1 real photo for the article body. You MUST place it using an <img> tag exactly as follows:
1. Exactly after the first <h2> tag:
   <img src="${pexelsImages[1]}" alt="in-content image" />
Do NOT alter the URL. Use it exactly as provided. DO NOT invent any other images. DO NOT place any images at the very beginning of the article.`;
                } else {
                    imageInstruction = `IMAGE INSTRUCTION:
DO NOT include any <img> tags in your HTML output. No images.`;
                }

                const contentPrompt = `You are an expert SEO content writer.

CRITICAL: YOU MUST RETURN RAW, VALID HTML ONLY. DO NOT USE MARKDOWN. DO NOT WRAP IN \`\`\`html CODE BLOCKS.
Do NOT include a main title, <h1> tag, or any main heading at the very top of the article. Start directly with the introduction paragraph.

TONE OF VOICE:
${toneClause}

AUDIENCE & LOCATION:
${audienceClause}

TEMPLATE:
${templateInstruction}

KEYWORD: "${statePayload.baseKeyword}"

PAGE CONTEXT (use this as the primary factual source for the article):
${statePayload.pageContext}

ARTICLE REQUIREMENTS:
- Minimum 800 words, well-structured with multiple H2/H3 sections
- Answer these People Also Ask questions naturally within the article: ${(statePayload.paaQuestions || []).join(" | ")}
- Highlight and mention these products/features: ${(statePayload.activeFeatures || []).join(", ")}

${imageInstruction}

LINK INJECTION REQUIREMENTS (CRITICAL):
You MUST inject the provided Global Links and Target URLs as proper HTML anchor tags (<a href='...'>Text</a>) naturally within the paragraphs.
${(statePayload.activeUrls || []).length > 0 ? `- Target URLs:
${(statePayload.activeUrls || []).map((url: string) => `  * ${url}`).join("\n")}
  Inject EACH Target URL as a natural contextual backlink exactly 2 times at different points. Use a relevant keyword phrase as anchor text, NOT the raw URL.` : ""}
${hasGlobalLinks ? `- Global Links (spread naturally, each 3-4 times throughout the article):
${globalLinks.map((url: string) => `  * ${url}`).join("\n")}
  Use varied, natural anchor text for each occurrence.` : ""}

SPACING RULE FOR ALL LINKS (MANDATORY):
Place a single space before every <a and after every </a> tag. The link text must never merge with adjacent words.
Correct: ...visit <a href="...">our services</a> for more...
Incorrect: ...visit<a href="...">our services</a>for more...

OUTPUT FORMAT:
- Output ONLY valid HTML. No markdown, no code fences, no explanation.
- Allowed tags: <h2>, <h3>, <p>, <ul>, <ol>, <li>, <a>, <img>
- Do NOT use <h1> tags.
- Do NOT wrap in <html>, <body>, or <article> tags.`;

                const contentResult = await generateContent(settings, contentPrompt);
                if (!contentResult.text) {
                    throw new Error(`Content generation failed: ${contentResult.errorDetails}`);
                }

                let htmlContent = contentResult.text;
                if (htmlContent.startsWith("```html")) htmlContent = htmlContent.replace(/^```html\n/, "").replace(/\n```$/, "");
                else if (htmlContent.startsWith("```")) htmlContent = htmlContent.replace(/^```\n/, "").replace(/\n```$/, "");
                htmlContent = htmlContent.replace(/^\s*<h1[^>]*>.*?<\/h1>\s*/i, "");

                statePayload.htmlContent = htmlContent;

                currentStep = 5;
                const { error: step4Err } = await supabase.from("seo_jobs").update({ current_step: currentStep, state_payload: statePayload }).eq("id", job.id);
                if (step4Err) throw new Error(`Failed to update step 4: ${step4Err.message}`);
            }
            else if (currentStep === 5) {
                // ── STEP 5: PUBLISH & INDEX ──
                let publishedUrl: string | null = null;
                const baseKeyword = statePayload.baseKeyword;
                const htmlContent = statePayload.htmlContent;
                const pexelsImages = statePayload.pexelsImages || [];

                if (targetPlatform === "WordPress") {
                    publishedUrl = await publishToWordPress(settings, baseKeyword, htmlContent, pexelsImages);
                } else {
                    publishedUrl = await publishToNotion(settings, baseKeyword, htmlContent);
                }

                if (!publishedUrl) {
                    throw new Error("Publishing failed to return a valid URL.");
                }

                // Dynamic Indexing
                if (settings.gcp_indexing_json && Object.keys(settings.gcp_indexing_json).length > 0) {
                    try {
                        let finalTargetUrl = publishedUrl;
                        if (settings.target_base_url) {
                            const urlObj = new URL(publishedUrl);
                            const slug = urlObj.pathname.split('/').filter(Boolean).pop() || "";
                            const baseUrl = settings.target_base_url.replace(/\/+$/, "");
                            finalTargetUrl = `${baseUrl}/${slug}`;
                            console.log(`[SEO Worker] Extracted slug '${slug}', Final Indexing URL: ${finalTargetUrl}`);
                        }
                        await pingGoogleIndexing(settings.gcp_indexing_json, finalTargetUrl);
                    } catch (err: any) {
                        console.error("[SEO Worker] Failed to ping indexing:", err.message);
                    }
                }

                // Clean up Campaign State
                await supabase.from("seo_campaigns").update({
                    used_keywords: null, target_pages: null, global_links: null
                }).eq("id", campaign.id);

                // Mark as Completed
                const { error: compErr } = await supabase.from("seo_jobs").update({
                    status: "completed",
                    current_step: 6, // Done
                    error_details: null,
                    state_payload: {} // Free up space
                }).eq("id", job.id);
                if (compErr) console.error(`[Worker] Failed to mark completed: ${compErr.message}`);

                console.log(`[Worker] 🎉 Job ${job.id} completely finished!`);
                break; // Exit the loop
            }
        }

    } catch (err: any) {
        // API Error & Rate Limit Handling
        console.error(`[Worker | Job ${job.id}] ❌ Error at Step ${currentStep}:`, err.message || err);
        const nextRetry = (job.retry_count || 0) + 1;
        const newStatus = nextRetry >= 3 ? "failed" : "pending";

        const { error: catchErr } = await supabase.from("seo_jobs").update({
            status: newStatus,
            retry_count: nextRetry,
            error_details: `Step ${currentStep} Error: ${err.message || "Unknown"}`,
            current_step: currentStep,
            state_payload: statePayload
        }).eq("id", job.id);

        if (catchErr) console.error(`[Worker] CRITICAL: Failed to save error state! Job may be stuck: ${catchErr.message}`);
    }
}

// ---------------------------------------------------------------------------
// HTML → Notion Blocks Converter
// Regex-based — safe for the Cloudflare Worker runtime (no DOM / jsdom needed)
// ---------------------------------------------------------------------------

interface NotionRichText {
    type: "text"
    text: { content: string; link?: { url: string } | null }
    annotations?: { bold?: boolean; italic?: boolean; code?: boolean }
}

interface NotionBlock {
    object: "block"
    type: string
    [key: string]: any
}

function parseInlineRichText(rawHtml: string): NotionRichText[] {
    const richText: NotionRichText[] = []
    const linkPattern = /<a\s+(?:[^>]*?\s+)?href="([^"]*)"[^>]*>(.*?)<\/a>/gi
    let lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = linkPattern.exec(rawHtml)) !== null) {
        if (match.index > lastIndex) {
            const plain = stripTags(rawHtml.slice(lastIndex, match.index))
            if (plain) richText.push({ type: "text", text: { content: plain, link: null } })
        }
        const linkText = stripTags(match[2]).trim() || match[1]
        richText.push({ type: "text", text: { content: linkText, link: { url: match[1].trim() } } })
        lastIndex = match.index + match[0].length
    }

    if (lastIndex < rawHtml.length) {
        const plain = stripTags(rawHtml.slice(lastIndex))
        if (plain) richText.push({ type: "text", text: { content: plain, link: null } })
    }

    return richText
        .map(rt => ({ ...rt, text: { ...rt.text, content: rt.text.content.slice(0, 2000) } }))
        .filter(rt => rt.text.content.length > 0)
}

function stripTags(html: string): string {
    return html
        .replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .trim()
}

export function convertHtmlToNotionBlocks(htmlString: string): NotionBlock[] {
    const blocks: NotionBlock[] = []
    const cleaned = htmlString.replace(/\r\n/g, "\n").replace(/\n\s*\n/g, "\n").trim()

    // ── Two-pass strategy ────────────────────────────────────────────────────
    // We need to preserve document order across two element types:
    //   Pass A: block elements  <h1-3>, <p>, <ul>, <ol>
    //   Pass B: void elements   <img>
    // Strategy: collect ALL matches with their character position, sort by
    // position, then emit Notion blocks in the correct reading order.

    type PositionedBlock = { pos: number; block: NotionBlock }
    const positioned: PositionedBlock[] = []

    // ── A. Block elements ─────────────────────────────────────────────────
    const blockPattern = /<(h[1-3]|p|ul|ol)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi
    let match: RegExpExecArray | null

    while ((match = blockPattern.exec(cleaned)) !== null) {
        const tag = match[1].toLowerCase()
        const innerHtml = match[3].trim()
        const pos = match.index

        switch (tag) {
            case "h1": {
                const rt = parseInlineRichText(innerHtml)
                if (rt.length) positioned.push({ pos, block: { object: "block", type: "heading_1", heading_1: { rich_text: rt } } })
                break
            }
            case "h2": {
                const rt = parseInlineRichText(innerHtml)
                if (rt.length) positioned.push({ pos, block: { object: "block", type: "heading_2", heading_2: { rich_text: rt } } })
                break
            }
            case "h3": {
                const rt = parseInlineRichText(innerHtml)
                if (rt.length) positioned.push({ pos, block: { object: "block", type: "heading_3", heading_3: { rich_text: rt } } })
                break
            }
            case "p": {
                const rt = parseInlineRichText(innerHtml)
                if (rt.length) positioned.push({ pos, block: { object: "block", type: "paragraph", paragraph: { rich_text: rt } } })
                break
            }
            case "ul": {
                const liPat = /<li[^>]*>([\s\S]*?)<\/li>/gi
                let li: RegExpExecArray | null
                let liOffset = pos
                while ((li = liPat.exec(innerHtml)) !== null) {
                    const rt = parseInlineRichText(li[1].trim())
                    if (rt.length) positioned.push({ pos: liOffset++, block: { object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: rt } } })
                }
                break
            }
            case "ol": {
                const liPat = /<li[^>]*>([\s\S]*?)<\/li>/gi
                let li: RegExpExecArray | null
                let liOffset = pos
                while ((li = liPat.exec(innerHtml)) !== null) {
                    const rt = parseInlineRichText(li[1].trim())
                    if (rt.length) positioned.push({ pos: liOffset++, block: { object: "block", type: "numbered_list_item", numbered_list_item: { rich_text: rt } } })
                }
                break
            }
        }
    }

    // ── B. Img tags (self-closing void elements) ──────────────────────────
    // Matches both <img src="..."> and <img src="..." />
    const imgPattern = /<img\s+[^>]*src=["']([^"']+)["'][^>]*\/?>/gi
    let imgMatch: RegExpExecArray | null

    while ((imgMatch = imgPattern.exec(cleaned)) !== null) {
        const srcValue = imgMatch[1].trim()
        if (!srcValue) continue
        positioned.push({
            pos: imgMatch.index,
            block: {
                object: "block",
                type: "image",
                image: { type: "external", external: { url: srcValue } }
            }
        })
    }

    // ── Sort all blocks by their position in the source HTML ──────────────
    positioned.sort((a, b) => a.pos - b.pos)
    blocks.push(...positioned.map(p => p.block))

    // ── Fallback: if nothing was parsed, wrap text in a paragraph ─────────
    if (blocks.length === 0) {
        const fallback = stripTags(htmlString).slice(0, 2000)
        if (fallback) blocks.push({ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: fallback, link: null } }] } })
    }

    return blocks
}

// ---------------------------------------------------------------------------
// Notion Publisher
// ---------------------------------------------------------------------------

async function publishToNotion(settings: any, title: string, htmlContent: string): Promise<string | null> {
    const apiKey = settings.notion_api_key as string
    const databaseId = settings.notion_database_id as string

    const allBlocks = convertHtmlToNotionBlocks(htmlContent)
    const firstBatch = allBlocks.slice(0, 100)
    const remainingBlocks = allBlocks.slice(100)

    const payload = {
        parent: { type: "database_id", database_id: databaseId },
        properties: {
            Name: { title: [{ type: "text", text: { content: title.slice(0, 2000) } }] }
        },
        children: firstBatch
    }

    try {
        const authHeader = `Bearer ${apiKey}`
        const authHeaderPreview = `Bearer ${apiKey.slice(0, 4)}...[length: ${apiKey.length}]`
        console.log(`[publishToNotion] 📤 Auth header: "${authHeaderPreview}"`)
        console.log(`[publishToNotion] 🎯 database_id: "${databaseId}"`)
        console.log(`[publishToNotion] 📦 Total blocks: ${allBlocks.length} (sending first ${firstBatch.length})`)

        const res = await fetch("https://api.notion.com/v1/pages", {
            method: "POST",
            headers: {
                "Authorization": authHeader,
                "Notion-Version": "2022-06-28",
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        })

        if (!res.ok) {
            const errorBody = await res.text()
            console.error(`[publishToNotion] ❌ HTTP ${res.status} ${res.statusText}`)
            console.error(`[publishToNotion] ❌ Body: ${errorBody}`)
            console.error(`[publishToNotion] ❌ Auth header was: "${authHeaderPreview}"`)
            return null
        }

        const data: any = await res.json()
        const pageId = data.id as string
        const pageUrl = data.url as string

        if (remainingBlocks.length > 0) {
            await appendNotionBlocks(pageId, remainingBlocks, apiKey)
        }

        return pageUrl
    } catch (e: any) {
        console.error("[Notion] publishToNotion threw:", e.message || e)
        throw new Error("Notion publish failed")
    }
}

async function appendNotionBlocks(pageId: string, blocks: NotionBlock[], apiKey: string): Promise<void> {
    const BATCH_SIZE = 100
    for (let i = 0; i < blocks.length; i += BATCH_SIZE) {
        const batch = blocks.slice(i, i + BATCH_SIZE)
        const res = await fetch(`https://api.notion.com/v1/blocks/${pageId}/children`, {
            method: "PATCH",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Notion-Version": "2022-06-28",
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ children: batch })
        })
        if (!res.ok) {
            const errBody = await res.text()
            console.error(`[Notion] Block append failed (${res.status}):`, errBody)
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function scrapeUrl(url: string): Promise<string> {
    if (!url) return ""
    try {
        const response = await fetch(url)
        const html = await response.text()
        const $ = cheerio.load(html)
        const elements = $("h1, h2, h3, p, li, table, tr, td, th, dl, dt, dd")
        return elements.text().replace(/\s+/g, " ").trim().substring(0, 3000)
    } catch (e) {
        console.error("[SEO Worker] Scraping failed:", e)
        return ""
    }
}

function mockFetchPAA(keyword: string): string[] {
    return [
        `What is the best way to do ${keyword}?`,
        `How does ${keyword} work?`,
        `What are the benefits of ${keyword}?`,
        `Is ${keyword} worth it?`,
        `How much does ${keyword} cost?`
    ]
}

function str2ab(str: string) {
    const buf = new ArrayBuffer(str.length);
    const bufView = new Uint8Array(buf);
    for (let i = 0, strLen = str.length; i < strLen; i++) {
        bufView[i] = str.charCodeAt(i);
    }
    return buf;
}

function bufferToBase64Url(buffer: ArrayBuffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signJwt(header: any, payload: any, privateKeyPem: string) {
    const encoder = new TextEncoder();
    const base64UrlEncodeStr = (str: string) => bufferToBase64Url(encoder.encode(str).buffer);

    const headerStr = base64UrlEncodeStr(JSON.stringify(header));
    const payloadStr = base64UrlEncodeStr(JSON.stringify(payload));
    const dataToSign = `${headerStr}.${payloadStr}`;

    const pemContents = privateKeyPem
        .replace(/-----BEGIN PRIVATE KEY-----/g, '')
        .replace(/-----END PRIVATE KEY-----/g, '')
        .replace(/\s/g, '');

    const binaryDer = str2ab(atob(pemContents));

    const cryptoKey = await crypto.subtle.importKey(
        "pkcs8",
        binaryDer,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"]
    );

    const signatureBytes = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        encoder.encode(dataToSign)
    );

    return `${dataToSign}.${bufferToBase64Url(signatureBytes)}`;
}

async function pingGoogleIndexing(gcpJson: any, url: string): Promise<void> {
    try {
        if (!gcpJson || !gcpJson.client_email || !gcpJson.private_key) {
            console.warn("[SEO Worker] Invalid GCP JSON. Skipping Google Indexing.");
            return;
        }

        console.log(`[SEO Worker] Pinging Google Indexing for ${url}...`);

        const now = Math.floor(Date.now() / 1000);
        const jwt = await signJwt(
            { alg: "RS256", typ: "JWT" },
            {
                iss: gcpJson.client_email,
                scope: "https://www.googleapis.com/auth/indexing",
                aud: "https://oauth2.googleapis.com/token",
                exp: now + 3600,
                iat: now,
            },
            gcpJson.private_key
        );

        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`
        });

        const tokenData = await tokenRes.json() as any;
        if (!tokenData.access_token) {
            console.error("[SEO Worker] Failed to get OAuth token:", tokenData);
            return;
        }

        const indexingRes = await fetch("https://indexing.googleapis.com/v3/urlNotifications:publish", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${tokenData.access_token}`
            },
            body: JSON.stringify({ url: url, type: "URL_UPDATED" })
        });

        const indexData = await indexingRes.json();
        console.log(`[SEO Worker] Google Indexing Response for ${url}:`, JSON.stringify(indexData));
    } catch (err: any) {
        console.error("[SEO Worker] Google Indexing Exception:", err.message);
    }
}

// ---------------------------------------------------------------------------
// Pexels Image Fetcher
// ---------------------------------------------------------------------------

/**
 * Fetches 2 real photo URLs from Pexels for the given keyword.
 * Returns an empty array if no API key is set or the request fails.
 */
async function fetchPexelsImages(apiKey: string | undefined | null, keyword: string, customDescription?: string): Promise<string[]> {
    if (!apiKey) {
        console.log("[Pexels] No API key configured — skipping image fetch")
        return []
    }
    try {
        let searchQuery = "business technology";
        if (customDescription) {
            const words = customDescription.split(/\s+/).filter(Boolean);
            if (words.length > 0) {
                searchQuery = words.slice(0, 2).join(' ');
            }
        } else if (keyword) {
            const words = keyword.split(/\s+/).filter(Boolean);
            if (words.length > 0) {
                searchQuery = words.slice(-2).join(' ');
            }
        }

        const query = encodeURIComponent(searchQuery)
        const res = await fetch(`https://api.pexels.com/v1/search?query=${query}&per_page=3&orientation=landscape`, {
            headers: { Authorization: apiKey }
        })
        if (!res.ok) {
            console.warn(`[Pexels] API returned ${res.status}: ${await res.text()}`)
            return []
        }
        const data: any = await res.json()
        const urls = (data.photos || [])
            .slice(0, 3)
            .map((photo: any) => photo?.src?.large || photo?.src?.original || "")
            .filter(Boolean)
        console.log(`[Pexels] Fetched ${urls.length} images for keyword: "${keyword}"`)
        return urls
    } catch (e: any) {
        console.error("[Pexels] Fetch failed:", e.message || e)
        return []
    }
}

// ---------------------------------------------------------------------------
// Template Prompt Selector
// ---------------------------------------------------------------------------

/**
 * Returns the format/structure instruction for Gemini based on templateType.
 */
function getTemplatePrompt(templateType: string): string {
    switch (templateType) {
        case "faq":
            return `Write a comprehensive, well-structured standard SEO blog post.
Conclude the article with a highly detailed FAQ section consisting of at least 5 relevant questions and answers.
Format the FAQ section with each question as an <h3> heading and the answer as a <p> paragraph immediately below it.`

        case "listicle":
            return `Format the entire article as a highly engaging 'Top X' numbered listicle (e.g., "Top 10 Reasons...").
Each list item must have a descriptive <h2> or <h3> title followed by a <p> paragraph with detailed explanation.
The intro and conclusion should be standard <p> paragraphs. The list items themselves should NOT use <ol>/<li> — use headings instead.`

        case "how-to":
            return `Format the article as a practical, step-by-step 'How-To' guide with actionable instructions.
Include a short intro paragraph, then present each step with a numbered <h2> heading (e.g., "Step 1: ...") followed by a detailed <p> explanation.
End with a conclusion summarising the key takeaways.`

        case "standard":
        default:
            return `Write a comprehensive, well-structured standard SEO blog post with a natural flow of sections.
Use H2 headings for main sections and H3 for sub-sections. Include a brief intro, multiple body sections, and a conclusion paragraph.`
    }
}

/**
 * Safety net for pollinations.ai URLs generated by Gemini.
 * Gemini sometimes ignores the "no spaces" instruction and generates URLs like:
 *   https://image.pollinations.ai/prompt/modern luxury villa?width=...
 * This function finds every pollinations.ai src URL in the HTML and replaces
 * any raw spaces (or %20) in the /prompt/... path with + signs.
 */
function sanitizePollinationsUrls(html: string): string {
    return html.replace(
        // Match the full pollinations.ai URL inside a src="..." attribute
        /(src=["'])https:\/\/image\.pollinations\.ai\/prompt\/([^?"']+)(\?[^"']*)(["'])/gi,
        (_fullMatch, srcOpen, promptPath, queryString, quote) => {
            // Replace any raw spaces or %20 in the prompt path with +
            const sanitized = promptPath
                .replace(/%20/g, "+")   // fix already-encoded spaces
                .replace(/ /g, "+")   // fix raw spaces
                .replace(/,/g, "")    // strip commas (invalid in URL paths)
                .replace(/["']/g, "")   // strip stray quotes
            console.log(`[sanitizePollinationsUrls] Fixed prompt path: "${promptPath}" → "${sanitized}"`)
            return `${srcOpen}https://image.pollinations.ai/prompt/${sanitized}${queryString}${quote}`
        }
    )
}

// ---------------------------------------------------------------------------
// WordPress Publisher
// ---------------------------------------------------------------------------

async function publishToWordPress(settings: any, title: string, htmlContent: string, pexelsImages: string[]): Promise<string | null> {
    const wpUrl = settings.wp_url as string;
    const wpUser = settings.wp_username as string;
    const wpPass = settings.wp_app_password as string;

    if (!wpUrl || !wpUser || !wpPass) {
        console.error("[WordPress] Missing credentials");
        return null;
    }

    const cleanUrl = wpUrl.replace(/\/$/, "");
    const endpoint = `${cleanUrl}/wp-json/wp/v2/posts`;
    const auth = btoa(`${wpUser}:${wpPass}`);

    let featuredMediaId: number | undefined;

    if (pexelsImages && pexelsImages.length > 0) {
        const imageUrl = pexelsImages[0];
        try {
            console.log(`[publishToWordPress] 🖼 Fetching image for featured media: ${imageUrl}`);
            const imgRes = await fetch(imageUrl);
            if (imgRes.ok) {
                const arrayBuffer = await imgRes.arrayBuffer();
                const mediaRes = await fetch(`${cleanUrl}/wp-json/wp/v2/media`, {
                    method: "POST",
                    headers: {
                        "Authorization": `Basic ${auth}`,
                        "Content-Type": "image/jpeg",
                        "Content-Disposition": 'attachment; filename="featured-image.jpg"'
                    },
                    body: arrayBuffer
                });

                if (mediaRes.ok) {
                    const mediaData: any = await mediaRes.json();
                    featuredMediaId = mediaData.id;
                    console.log(`[publishToWordPress] ✅ Uploaded featured media ID: ${featuredMediaId}`);
                } else {
                    console.error(`[publishToWordPress] ❌ Failed to upload media: ${await mediaRes.text()}`);
                }
            }
        } catch (e: any) {
            console.error(`[publishToWordPress] ❌ Error uploading featured image: ${e.message}`);
        }
    }

    try {
        console.log(`[publishToWordPress] 📤 Publishing to: "${endpoint}"`);
        const res = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Basic ${auth}`
            },
            body: JSON.stringify({
                title: title,
                content: htmlContent,
                status: "publish",
                ...(featuredMediaId ? { featured_media: featuredMediaId } : {})
            })
        });

        if (!res.ok) {
            const errorBody = await res.text();
            console.error(`[publishToWordPress] ❌ HTTP ${res.status} ${res.statusText}`);
            console.error(`[publishToWordPress] ❌ Body: ${errorBody}`);
            return null;
        }

        const data: any = await res.json();
        return data.link as string;
    } catch (e: any) {
        console.error("[WordPress] publishToWordPress threw:", e.message || e);
        throw new Error("WordPress publish failed");
    }
}
