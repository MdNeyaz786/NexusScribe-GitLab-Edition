"use server"

import { createServiceRoleClient } from "@/lib/supabase-admin"

import { cookies } from "next/headers";
import { randomUUID } from "crypto";

async function getUserId() {
    const cookieStore = await cookies();
    let deviceId = cookieStore.get("device_id")?.value;
    
    if (!deviceId) {
        deviceId = randomUUID();
        cookieStore.set("device_id", deviceId, { 
            expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
            httpOnly: true,
            path: "/"
        });
    }
    
    return deviceId;
}
import { GoogleGenerativeAI } from "@google/generative-ai"
import { getUserUsage } from "@/lib/usage"

export async function testGeminiConnection(apiKey: string) {
    if (!apiKey) return { success: false, message: "API Key is required" }
    try {
        const genAI = new GoogleGenerativeAI(apiKey)
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" })
        const result = await model.generateContent("Say 'connection successful'")
        const text = result.response.text()
        return { success: true, message: text }
    } catch (error: any) {
        return { success: false, message: error.message || "Failed to connect to Gemini API" }
    }
}

export async function saveSeoSettings(data: any) {
    try {
        // ── Auth ──────────────────────────────────────────────────────────────────
        const userId = await getUserId();

        // ── Debug Payload ─────────────────────────────────────────────────────────
        console.log("[saveSeoSettings] 📦 Payload from frontend:", JSON.stringify({
            gemini_key_1_length:   data.gemini_key_1?.length    ?? 0,
            is_key_1_paid:         data.is_key_1_paid,
            gemini_key_2_present:  !!data.gemini_key_2,
            is_key_2_paid:         data.is_key_2_paid,
            notion_api_key_prefix: data.notion_api_key?.slice(0, 10) ?? "MISSING",
            notion_database_id:    data.notion_database_id        ?? "MISSING",
            gcp_json_present:      !!data.gcp_indexing_json,
        }, null, 2))

        const supabase = createServiceRoleClient()

        const upsertPayload = {
            user_id:            userId,
            gemini_key_1:       data.gemini_key_1       ?? null,
            is_key_1_paid:      data.is_key_1_paid      ?? false,
            gemini_key_2:       data.gemini_key_2       ?? null,
            is_key_2_paid:      data.is_key_2_paid      ?? false,
            notion_api_key:     data.notion_api_key,
            notion_database_id: data.notion_database_id,
            wp_url:             data.wp_url             ?? null,
            wp_username:        data.wp_username        ?? null,
            wp_app_password:    data.wp_app_password    ?? null,
            pexels_api_key:     data.pexels_api_key     ?? null,
            target_base_url:    data.target_base_url    ?? null,
            gcp_indexing_json:  data.gcp_indexing_json,
            updated_at:         new Date().toISOString()
        }

        const { error } = await supabase
            .from("seo_settings")
            .upsert(upsertPayload, { onConflict: 'user_id' })

        if (error) {
            console.error("[saveSeoSettings] ❌ Supabase upsert ERROR:", JSON.stringify(error, null, 2))
            return { success: false, message: `DB error: ${error.message}` }
        }

        console.log("[saveSeoSettings] 🎉 Saved successfully for userId:", userId)
        return { success: true, message: "Settings saved successfully" }

    } catch (err: any) {
        console.error("[saveSeoSettings] 💥 Unexpected exception:", err?.message ?? err)
        return { success: false, message: "An unexpected server error occurred." }
    }
}

export async function getSeoSettings() {
    try {
        const userId = await getUserId()

        const supabase = createServiceRoleClient()
        const [settingsRes, usage] = await Promise.all([
            supabase.from("seo_settings").select("*").eq("user_id", userId).single(),
            getUserUsage(userId)
        ])

        if (settingsRes.error && settingsRes.error.code !== 'PGRST116') {
            console.error("[getSeoSettings] Supabase error:", settingsRes.error.message)
        }
        
        let usedThisMonth = 0;
        if (usage?.cycle_start) {
            const { count, error: countError } = await supabase
                .from("seo_jobs")
                .select("*", { count: 'exact', head: true })
                .eq("user_id", userId)
                .gte("created_at", usage.cycle_start);

            if (!countError) {
                usedThisMonth = count || 0;
            }
        }
        
        const data = settingsRes.data ?? null
        return data ? { ...data, is_pro: usage?.plan_type === "pro", usedThisMonth, limit: 60 } : { is_pro: usage?.plan_type === "pro", usedThisMonth, limit: 60 }
    } catch (err: any) {
        console.error("[getSeoSettings] Unexpected exception:", err?.message ?? err)
        return null
    }
}

// ── Helper: Stateful Scheduler (Max 2 per day, Strict UTC) ────────────
class SmartScheduler {
    private counts: Record<string, number>;
    private currentDate: Date;

    constructor(counts: Record<string, number>) {
        this.counts = counts;
        this.currentDate = new Date();
    }

    private getUtcDateString(d: Date): string {
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }

    getNextDate(): string {
        while (true) {
            const dayStr = this.getUtcDateString(this.currentDate);
            const count = this.counts[dayStr] || 0;

            if (count < 2) {
                this.counts[dayStr] = count + 1;
                // Add staggered minutes
                const staggeredDate = new Date(this.currentDate);
                staggeredDate.setUTCMinutes(staggeredDate.getUTCMinutes() + count * 5);
                return staggeredDate.toISOString();
            }

            // Move to next day in UTC
            this.currentDate.setUTCDate(this.currentDate.getUTCDate() + 1);
            // Reset hours/minutes when rolling over
            this.currentDate.setUTCHours(0, 0, 0, 0);
        }
    }
}

// ── Helper: Generate keywords via Gemini server-side ─────────────────────────
async function generateKeywords(
    apiKey: string,
    n: number,
    pageUrl: string,
    description: string,
    location: string,
    isGlobal: boolean
): Promise<string[]> {
    const genAI = new GoogleGenerativeAI(apiKey)
    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" })

    const context = [
        pageUrl ? `URL: ${pageUrl}` : null,
        description ? `Description: ${description}` : null,
        isGlobal ? "Audience: Global" : `Location: ${location}`,
    ].filter(Boolean).join(". ")

    const prompt = `Generate a JSON array of exactly ${n} highly distinct, non-overlapping long-tail SEO keywords.
Context: ${context}
Rules:
- Each keyword must be between 4–8 words long
- They must target different user intents (informational, commercial, transactional)
- No duplicates or very similar phrases
- Return ONLY a raw JSON array of strings, no markdown, no explanation.
Example: ["keyword one here", "another keyword here"]`

    try {
        const result = await model.generateContent(prompt)
        const raw = result.response.text().trim()
        // Strip possible markdown code fences
        const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim()
        const keywords = JSON.parse(cleaned)
        if (Array.isArray(keywords)) return keywords.slice(0, n)
    } catch (e) {
        console.error("[generateKeywords] Parse/API error:", e)
    }
    // Fallback: generate generic keywords if Gemini fails
    return Array.from({ length: n }, (_, i) => `${pageUrl || "site"} seo keyword ${i + 1}`)
}

export async function launchSeoCampaign(data: any) {
    try {
        const userId = await getUserId()

        const supabase = createServiceRoleClient()
        const usage = await getUserUsage(userId);

        if (usage.plan_type !== "pro") {
            return { success: false, message: "PRO_REQUIRED" }
        }

        const cycleStart = usage.cycle_start;

        // ── Destructure enriched payload ──────────────────────────────────────────
        const {
            location          = "",
            is_global         = false,
            template_type     = "standard",
            tone_of_voice     = "professional",
            articles_to_gen   = 1,
            campaign_strategy = "merge",
            posting_frequency = "post_all_now",
            custom_keyword    = "",
            target_pages      = [],
            global_links      = [],
            target_platform   = "Notion",
        } = data

        console.log("\n=============================================");
        console.log("[DEBUG: launchSeoCampaign] 📥 INCOMING RAW PAYLOAD:");
        console.log(JSON.stringify({ target_pages, posting_frequency, articles_to_gen, campaign_strategy }, null, 2));
        console.log("=============================================\n");

        const N = Math.min(Math.max(Number(articles_to_gen) || 1, 1), 30)

        // ── Check Monthly Limits ──────────────────────────────────────────────────
        const target_pages_count = target_pages.filter((p: any) => p.page_url?.trim() !== "").length || 0;
        const requested_posts = campaign_strategy === "separate" ? (target_pages_count * N) : N;

        const { count, error: countError } = await supabase
            .from("seo_jobs")
            .select('*', { count: 'exact', head: true })
            .eq("user_id", userId)
            .gte("created_at", cycleStart)

        if (countError) {
            console.error("[launchSeoCampaign] Job count error:", countError)
            return { success: false, message: "Failed to verify usage limits" }
        }

        const current_count = count || 0;
        if (current_count + requested_posts > 60) {
            return { 
                success: false, 
                message: `You have published ${current_count} posts this cycle. Only ${60 - current_count} left. Cannot add ${requested_posts} more.` 
            }
        }

        // ── 1. Insert Campaign ────────────────────────────────────────────────────
        const { data: campaign, error: campaignError } = await supabase
            .from("seo_campaigns")
            .insert({
                user_id:            userId,
                location:           is_global ? "Global" : location,
                template_type,
                target_pages,
                global_links,
                used_keywords:      [],
                current_link_index: 0
            })
            .select()
            .single()

        if (campaignError || !campaign) {
            console.error("[launchSeoCampaign] Campaign insert error:", campaignError)
            return { success: false, message: "Failed to create campaign" }
        }

        // ── 1.5 Fetch Existing Schedule State for Scheduler ───────────────────────
        const todayUtc = new Date();
        todayUtc.setUTCHours(0, 0, 0, 0);

        const { data: upcomingJobs, error: scheduleError } = await supabase
            .from("seo_jobs")
            .select("publish_date")
            .eq("user_id", userId)
            .in("status", ["pending", "processing", "running", "error"])
            .gte("publish_date", todayUtc.toISOString())

        if (scheduleError) {
            console.error("[launchSeoCampaign] Schedule fetch error:", scheduleError)
        }

        const scheduledCounts: Record<string, number> = {};
        for (const j of upcomingJobs || []) {
            if (j.publish_date) {
                const d = new Date(j.publish_date);
                const dayStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
                scheduledCounts[dayStr] = (scheduledCounts[dayStr] || 0) + 1;
            }
        }

        const scheduler = new SmartScheduler(scheduledCounts);

        // ── 2. Determine keywords & Build Job Rows ────────────────────────────────
        let apiKey = "";
        if (!custom_keyword || !custom_keyword.trim()) {
            const { data: settingsRow } = await supabase
                .from("seo_settings")
                .select("gemini_key_1")
                .eq("user_id", userId)
                .single()

            apiKey = settingsRow?.gemini_key_1
            if (!apiKey) {
                return { success: false, message: "Gemini Key 1 not set in Settings. Please save it first." }
            }
        }

        let jobRows: any[] = [];
        let jobIndex = 0;

        if (campaign_strategy === "separate") {
            // SEPARATE STRATEGY: One distinct set of jobs per page
            for (const page of target_pages) {
                const pageUrl = page.page_url || "";
                const actualCustomDesc = page.custom_description || null;
                const featuresStr = page.products_or_features?.filter(Boolean).join(", ") || "";
                const geminiDesc = actualCustomDesc || featuresStr;

                let pageKeywords: string[];
                if (custom_keyword && custom_keyword.trim()) {
                    pageKeywords = Array(N).fill(custom_keyword.trim());
                } else {
                    console.log(`[DEBUG] SENDING TO GEMINI (SEPARATE): ${pageUrl}`);
                    pageKeywords = await generateKeywords(apiKey, N, pageUrl, geminiDesc, location, is_global);
                }

                const strictPayload = JSON.stringify({
                    strategy: "separate",
                    url: pageUrl,
                    desc: actualCustomDesc,
                    features: page.products_or_features || []
                });

                const newRows = pageKeywords.map((kw: string) => ({
                    user_id:            userId,
                    campaign_id:        campaign.id,
                    status:             "pending",
                    retry_count:        0,
                    template_type,
                    target_keyword:     kw,
                    tone_of_voice,
                    is_global,
                    target_platform,
                    custom_description: strictPayload,
                    publish_date:       scheduler.getNextDate(),
                }));
                jobRows.push(...newRows);
            }
        } else {
            // MERGE STRATEGY: Combine all pages into one string for cluster topic
            const combinedUrl = target_pages.map((p: any) => p.page_url).filter(Boolean).join(" | ");
            const combinedDesc = target_pages.map((p: any) => p.custom_description || p.products_or_features?.filter(Boolean).join(", ")).filter(Boolean).join(" | ");

            const strictPayload = JSON.stringify({
                strategy: "merge",
                pages: target_pages.map((p: any) => ({
                    url: p.page_url || "",
                    desc: p.custom_description || null,
                    features: p.products_or_features || []
                }))
            });

            let mergedKeywords: string[];
            if (custom_keyword && custom_keyword.trim()) {
                mergedKeywords = Array(N).fill(custom_keyword.trim());
            } else {
                console.log(`[DEBUG] SENDING TO GEMINI (MERGE): ${combinedUrl}`);
                mergedKeywords = await generateKeywords(apiKey, N, combinedUrl, combinedDesc, location, is_global);
            }

            jobRows = mergedKeywords.map((kw: string, i: number) => ({
                user_id:            userId,
                campaign_id:        campaign.id,
                status:             "pending",
                retry_count:        0,
                template_type,
                target_keyword:     kw,
                tone_of_voice,
                is_global,
                target_platform,
                custom_description: strictPayload,
                publish_date:       scheduler.getNextDate(),
            }));
        }

        console.log("\n=============================================");
        console.log("[DEBUG: launchSeoCampaign] 💾 INSERTING JOB ROWS TO SUPABASE:");
        console.log(JSON.stringify(jobRows, null, 2));
        console.log("=============================================\n");

        const { error: jobError } = await supabase.from("seo_jobs").insert(jobRows)

        if (jobError) {
            console.error("[launchSeoCampaign] Job insert error:", jobError)
            return { success: false, message: `Failed to queue jobs: ${jobError.message}` }
        }

        return {
            success: true,
            message: `✅ ${N} job${N > 1 ? "s" : ""} queued successfully!`,
        }
    } catch (err: any) {
        console.error("[launchSeoCampaign] Unexpected exception:", err?.message ?? err)
        return { success: false, message: "An unexpected server error occurred." }
    }
}

export async function getSeoJobs() {
    try {
        const userId = await getUserId()

        const supabase = createServiceRoleClient()
        const { data, error } = await supabase
            .from("seo_jobs")
            .select(`
                id,
                status,
                retry_count,
                error_details,
                template_type,
                target_keyword,
                tone_of_voice,
                is_global,
                publish_date,
                created_at,
                seo_campaigns (
                    location,
                    template_type
                )
            `)
            .eq("user_id", userId)
            .order("created_at", { ascending: false })

        if (error) {
            console.error("[getSeoJobs] Supabase error:", error.message)
            return []
        }
        return data || []
    } catch (err: any) {
        console.error("[getSeoJobs] Unexpected exception:", err?.message ?? err)
        return []
    }
}

export async function checkUrlAccessibility(url: string) {
    try {
        const res = await fetch(url, { 
            method: "GET", 
            headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
            signal: AbortSignal.timeout(5000)
        });

        if (res.redirected) {
            const finalUrl = res.url.toLowerCase();
            if (
                finalUrl.includes("login") || 
                finalUrl.includes("sign-in") || 
                finalUrl.includes("signin") || 
                finalUrl.includes("auth") || 
                finalUrl.includes("clerk")
            ) {
                return { accessible: false, reason: "Protected Page" };
            }
        }

        if (res.ok) {
            return { accessible: true };
        } else {
            return { accessible: false, reason: `Status ${res.status}` };
        }
    } catch (e: any) {
        return { accessible: false, reason: e.name === "TimeoutError" ? "Timeout" : "Network Error" };
    }
}

export async function verifyNotionCredentials(apiKey: string, dbId: string) {
    try {
        const res = await fetch(`https://api.notion.com/v1/databases/${dbId}`, {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Notion-Version": "2022-06-28"
            }
        });
        if (res.ok) {
            return { success: true };
        } else {
            const data = await res.json().catch(() => ({}));
            return { success: false, error: data.message || `Notion API Error: ${res.statusText}` };
        }
    } catch (e: any) {
        return { success: false, error: e.message };
    }
}

export async function verifyWordPressCredentials(url: string, user: string, pass: string) {
    try {
        const cleanUrl = url.replace(/\/$/, "");
        const auth = btoa(`${user}:${pass}`);
        const res = await fetch(`${cleanUrl}/wp-json/wp/v2/users/me`, {
            method: "GET",
            headers: {
                "Authorization": `Basic ${auth}`
            }
        });
        if (res.ok) {
            return { success: true };
        } else {
            const data = await res.json().catch(() => ({}));
            return { success: false, error: data.message || `WordPress API Error: ${res.statusText}` };
        }
    } catch (e: any) {
        return { success: false, error: e.message };
    }
}
