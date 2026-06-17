"use client"

import { useState, useEffect } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { testGeminiConnection, saveSeoSettings, getSeoSettings, launchSeoCampaign, getSeoJobs, checkUrlAccessibility, verifyNotionCredentials, verifyWordPressCredentials } from "./actions"
import { Loader2, Plus, Trash2, Link as LinkIcon, RefreshCw, Settings, LayoutTemplate, Rocket, KeyRound, AlertCircle, ShieldAlert, Globe, MapPin, Wand2, Clock } from "lucide-react"
import { useUpgradeModal } from "@/components/UpgradeModal"
import Image from "next/image"

// ── Custom Paid-Key Warning Modal ────────────────────────────────────────────
function PaidKeyWarningModal({
    keyNum,
    onConfirm,
    onCancel
}: {
    keyNum: 1 | 2
    onConfirm: () => void
    onCancel: () => void
}) {
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={onCancel}
            />

            {/* Panel */}
            <div className="relative z-10 w-full max-w-md mx-4 rounded-2xl border border-amber-500/30 bg-card shadow-2xl shadow-amber-500/10 p-6 space-y-5 animate-in fade-in zoom-in-95 duration-200">

                {/* Icon + Title */}
                <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/15 ring-1 ring-amber-500/30">
                        <ShieldAlert className="h-5 w-5 text-amber-500" />
                    </div>
                    <div>
                        <h2 className="text-base font-semibold text-foreground">Enable Paid Key Mode?</h2>
                        <p className="text-xs text-muted-foreground mt-0.5">Gemini API Key {keyNum}</p>
                    </div>
                </div>

                {/* Body */}
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm text-amber-200/90 space-y-2">
                    <p>
                        If this key is <span className="font-semibold text-amber-400">not</span> connected
                        to an active Google Cloud billing account, blog generation will fail once
                        the free daily quota is exceeded.
                    </p>
                    <p className="text-amber-300/70 text-xs">
                        Only enable this if billing is active on your Google Cloud project and
                        you are intentionally using a paid Gemini plan for Key {keyNum}.
                    </p>
                </div>

                {/* Actions */}
                <div className="flex gap-3 justify-end pt-1">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onCancel}
                        className="text-muted-foreground hover:text-foreground"
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        onClick={onConfirm}
                        className="bg-amber-500 hover:bg-amber-600 text-foreground font-semibold shadow-md shadow-amber-500/20"
                    >
                        Yes, Enable Paid Mode
                    </Button>
                </div>
            </div>
        </div>
    )
}

export default function SeoAutomatorPage() {
    const [isLoading, setIsLoading] = useState(true)
    const [settings, setSettings] = useState({ gcp_indexing_json: "" })
    const [isPro, setIsPro] = useState(false)
    const [usedThisMonth, setUsedThisMonth] = useState(0)
    const [monthlyLimit, setMonthlyLimit] = useState(60)
    const { openUpgradeModal } = useUpgradeModal()

    // Gemini dual-key state
    const [geminiKey1, setGeminiKey1] = useState("")
    const [isKey1Paid, setIsKey1Paid] = useState(false)
    const [geminiKey2, setGeminiKey2] = useState("")
    const [isKey2Paid, setIsKey2Paid] = useState(false)

    // Notion state
    const [notionApiKey, setNotionApiKey] = useState("")
    const [notionDbId, setNotionDbId] = useState("")

    // Pexels state
    const [pexelsApiKey, setPexelsApiKey] = useState("")

    const [isTesting, setIsTesting] = useState(false)
    const [isTestingNotion, setIsTestingNotion] = useState(false)
    const [isTestingWp, setIsTestingWp] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [isLaunching, setIsLaunching] = useState(false)

    // Paid-key warning modal state
    const [paidWarning, setPaidWarning] = useState<{
        keyNum: 1 | 2
        setter: (v: boolean) => void
    } | null>(null)

    // WP State
    const [wpUrl, setWpUrl] = useState("")
    const [wpUsername, setWpUsername] = useState("")
    const [wpAppPassword, setWpAppPassword] = useState("")

    // Target Base URL State
    const [targetBaseUrl, setTargetBaseUrl] = useState("")
    const [isTestingBaseUrl, setIsTestingBaseUrl] = useState(false)

    // Campaign Builder State
    const [targetPlatform, setTargetPlatform] = useState("Notion")
    const [location, setLocation] = useState("")
    const [isGlobal, setIsGlobal] = useState(false)
    const [templateType, setTemplateType] = useState("standard")
    const [toneOfVoice, setToneOfVoice] = useState("professional")
    const [customKeyword, setCustomKeyword] = useState("")
    const [articlesToGen, setArticlesToGen] = useState(1)
    const [campaignStrategy, setCampaignStrategy] = useState("merge")
    const [postingFrequency, setPostingFrequency] = useState("post_all_now")
    const [targetPages, setTargetPages] = useState([{ page_url: "", custom_description: "", products_or_features: [""], isAccessible: null as null | boolean | "loading" | string }])
    const [globalLinks, setGlobalLinks] = useState([{ url: "", anchor: "" }])
    const [urlTimers, setUrlTimers] = useState<Record<number, NodeJS.Timeout>>({})

    // Jobs State
    const [jobs, setJobs] = useState<any[]>([])
    
    // UI State
    const [activeTab, setActiveTab] = useState("campaigns")

    useEffect(() => {
        const init = async () => {
            const data = await getSeoSettings()
            if (data) {
                setSettings({
                    gcp_indexing_json: data.gcp_indexing_json && Object.keys(data.gcp_indexing_json).length > 0
                        ? JSON.stringify(data.gcp_indexing_json, null, 2)
                        : ""
                })
                setIsPro(data.is_pro || false)
                setUsedThisMonth(data.usedThisMonth || 0)
                setMonthlyLimit(data.limit || 60)
                setGeminiKey1(data.gemini_key_1 || "")
                setIsKey1Paid(data.is_key_1_paid || false)
                setGeminiKey2(data.gemini_key_2 || "")
                setIsKey2Paid(data.is_key_2_paid || false)
                setNotionApiKey(data.notion_api_key || "")
                setNotionDbId(data.notion_database_id || "")
                setWpUrl(data.wp_url || "")
                setWpUsername(data.wp_username || "")
                setWpAppPassword(data.wp_app_password || "")
                setPexelsApiKey(data.pexels_api_key || "")
                setTargetBaseUrl(data.target_base_url || "")
            }
            fetchJobs()
            setIsLoading(false)
        }
        init()

        // Auto-refresh jobs every 10 seconds
        const interval = setInterval(fetchJobs, 10000)
        return () => clearInterval(interval)
    }, [])

    const fetchJobs = async () => {
        try {
            const data = await getSeoJobs()
            setJobs(data)
        } catch (err) {
            console.error("[fetchJobs] polling error:", err)
        }
    }

    // ── Paid Key Checkbox Handler ───────────────────────────────────────────
    const handleVerifyNotion = async () => {
        if (!notionApiKey || !notionDbId) {
            toast.error("Please fill all fields to verify")
            return
        }
        setIsTestingNotion(true)
        try {
            const res = await verifyNotionCredentials(notionApiKey, notionDbId)
            if (res.success) {
                toast.success("Notion Verification successful!")
            } else {
                toast.error(`Verification failed. ${res.error}`)
            }
        } finally {
            setIsTestingNotion(false)
        }
    }

    const handleVerifyWp = async () => {
        if (!wpUrl || !wpUsername || !wpAppPassword) {
            toast.error("Please fill all fields to verify")
            return
        }
        setIsTestingWp(true)
        try {
            const res = await verifyWordPressCredentials(wpUrl, wpUsername, wpAppPassword)
            if (res.success) {
                toast.success("WordPress Verification successful!")
            } else {
                toast.error(`Verification failed. ${res.error}`)
            }
        } finally {
            setIsTestingWp(false)
        }
    }

    const handleVerifyBaseUrl = async () => {
        if (!targetBaseUrl) {
            toast.error("Please enter a Target Base URL to verify")
            return
        }
        setIsTestingBaseUrl(true)
        try {
            const isAccessible = await checkUrlAccessibility(targetBaseUrl)
            if (isAccessible) {
                toast.success("Target Base URL is reachable!")
            } else {
                toast.error("Target Base URL is unreachable or returned an error.")
            }
        } finally {
            setIsTestingBaseUrl(false)
        }
    }

    const handlePaidToggle = (
        keyNum: 1 | 2,
        currentValue: boolean,
        setter: (v: boolean) => void
    ) => {
        if (!currentValue) {
            // Show custom modal instead of browser confirm()
            setPaidWarning({ keyNum, setter })
        } else {
            setter(false)
        }
    }

    const handleTestGemini = async () => {
        if (!geminiKey1) {
            toast.error("Enter Gemini Key 1 first")
            return
        }
        setIsTesting(true)
        const res = await testGeminiConnection(geminiKey1)
        if (res.success) {
            toast.success("Connection Successful!", { description: res.message })
        } else {
            toast.error("Connection Failed", { description: res.message })
        }
        setIsTesting(false)
    }

    const handleSaveSettings = async () => {
        setIsSaving(true)
        let parsedJson = null
        if (settings.gcp_indexing_json && settings.gcp_indexing_json.trim() !== "") {
            try {
                parsedJson = JSON.parse(settings.gcp_indexing_json)
                if (!parsedJson || typeof parsedJson !== "object") {
                    throw new Error("JSON must be an object.")
                }
                if (!parsedJson.client_email || !parsedJson.private_key || parsedJson.type !== "service_account") {
                    throw new Error("Missing required fields. Must contain 'client_email', 'private_key', and 'type': 'service_account'.")
                }
            } catch (e: any) {
                toast.error("Invalid GCP JSON format", { description: e.message || "Please check for missing brackets or quotes." })
                setIsSaving(false)
                return
            }
        }

        try {
            const res = await saveSeoSettings({
                gemini_key_1: geminiKey1,
                is_key_1_paid: isKey1Paid,
                gemini_key_2: geminiKey2 || null,
                is_key_2_paid: isKey2Paid,
                notion_api_key: notionApiKey,
                notion_database_id: notionDbId,
                wp_url: wpUrl || null,
                wp_username: wpUsername || null,
                wp_app_password: wpAppPassword || null,
                pexels_api_key: pexelsApiKey || null,
                target_base_url: targetBaseUrl || null,
                gcp_indexing_json: parsedJson
            })
            if (res.success) toast.success("Settings saved successfully")
            else toast.error(res.message ?? "Failed to save settings")
        } catch (err: any) {
            console.error("[handleSaveSettings] Client-side catch:", err)
            toast.error("An unexpected error occurred. Please try again.")
        } finally {
            setIsSaving(false)
        }
    }

    const handleAddTargetPage = () => {
        setTargetPages([...targetPages, { page_url: "", custom_description: "", products_or_features: [""], isAccessible: null }])
    }

    const handleDeleteTargetPage = (index: number) => {
        const newPages = [...targetPages]
        newPages.splice(index, 1)
        setTargetPages(newPages)
    }

    const handleAddFeature = (pageIndex: number) => {
        const newPages = [...targetPages]
        newPages[pageIndex].products_or_features.push("")
        setTargetPages(newPages)
    }

    const handleUpdateFeature = (pageIndex: number, featureIndex: number, value: string) => {
        const newPages = [...targetPages]
        newPages[pageIndex].products_or_features[featureIndex] = value
        setTargetPages(newPages)
    }

    const handleLaunchCampaign = async () => {
        if (!isGlobal && !location.trim()) {
            toast.error("Please enter a Target Location or check 'Global Audience'")
            return
        }

        if (targetPlatform === "Notion") {
            if (!notionApiKey || !notionDbId) {
                toast.error("Please complete Notion settings before launching.")
                return
            }
        } else if (targetPlatform === "WordPress") {
            if (!wpUrl || !wpUsername || !wpAppPassword) {
                toast.error("Please complete WordPress settings before launching.")
                return
            }
        }

        const validPages = targetPages.filter(p => p.page_url.trim() !== "")
        if (validPages.length === 0) {
            toast.error("Add at least one Target URL")
            return
        }

        for (let i = 0; i < targetPages.length; i++) {
            const page = targetPages[i];
            if (page.page_url.trim() !== "") {
                const text = page.custom_description.trim();
                const wc = text === "" ? 0 : text.split(/\s+/).length;
                if (wc > 0 && (wc < 10 || wc > 150)) {
                    toast.error(`Target Page ${i+1}: Description must be between 10 and 150 words.`);
                    return;
                }
                if (page.isAccessible === false && wc === 0) {
                    toast.error(`Target Page ${i+1}: Page is protected or broken. Give description for AI!`);
                    return;
                }
            }
        }

        setIsLaunching(true)
        try {
            const res = await launchSeoCampaign({
                location,
                is_global: isGlobal,
                template_type: templateType,
                tone_of_voice: toneOfVoice,
                articles_to_gen: articlesToGen,
                campaign_strategy: campaignStrategy,
                posting_frequency: postingFrequency,
                custom_keyword: customKeyword,
                target_pages: validPages,
                global_links: globalLinks.filter(l => l.url.trim() !== "").map(l => l.url),
                target_platform: targetPlatform
            })
            if (res.success) {
                toast.success(res.message ?? "Campaign launched successfully!")
                setLocation("")
                setIsGlobal(false)
                setCustomKeyword("")
                setArticlesToGen(1)
                setPostingFrequency("post_all_now")
                setTargetPages([{ page_url: "", custom_description: "", products_or_features: [""], isAccessible: null }])
                fetchJobs()
            } else {
                if (res.message === "PRO_REQUIRED") {
                    openUpgradeModal()
                } else {
                    toast.error(res.message ?? "Failed to launch campaign")
                }
            }
        } catch (err: any) {
            console.error("[handleLaunchCampaign] Client-side catch:", err)
            toast.error("An unexpected error occurred. Please try again.")
        } finally {
            setIsLaunching(false)
        }
    }

    // ── Status Badge Helper ─────────────────────────────────────────────────
    const getStatusBadge = (job: any) => {
        const base = "mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider transition-colors"
        switch (job.status) {
            case "completed": return <span className={`${base} bg-green-500/10 text-green-600 dark:text-green-400`}>completed</span>
            case "running": return <span className={`${base} bg-blue-500/10 text-blue-600 dark:text-blue-400`}>running</span>
            case "failed": return <span className={`${base} bg-red-500/10 text-red-600 dark:text-red-400`}>failed</span>
            case "error": return (
                <button
                    type="button"
                    onClick={() => toast.error("Job Error Details", {
                        description: job.error_details || "No details available.",
                        duration: 10000
                    })}
                    className={`${base} bg-orange-500/10 text-orange-600 dark:text-orange-400 hover:bg-orange-500/20 cursor-pointer`}
                    title="Click to see error details"
                >
                    <AlertCircle className="h-2.5 w-2.5" /> error
                </button>
            )
            default: return <span className={`${base} bg-muted/50 text-muted-foreground dark:text-muted-foreground/80`}>{job.status}</span>
        }
    }

    if (isLoading) return <div className="p-8 flex justify-center items-center min-h-screen bg-muted/30"><Loader2 className="animate-spin h-8 w-8 text-indigo-600" /></div>

    return (
        <div className="min-h-screen bg-background text-foreground pb-12">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 max-w-6xl">

                {/* ── Paid Key Warning Modal ── */}
                {paidWarning && (
                    <PaidKeyWarningModal
                        keyNum={paidWarning.keyNum}
                        onConfirm={() => {
                            paidWarning.setter(true)
                            setPaidWarning(null)
                        }}
                        onCancel={() => setPaidWarning(null)}
                    />
                )}
                <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-6">
                    <div className="flex flex-col md:flex-row md:items-center justify-between border-b pb-4 gap-4">
                        <div>
                            <h1 className="text-3xl font-bold tracking-tight bg-gradient-to-r from-primary to-blue-600 bg-clip-text text-transparent">Auto Blogger</h1>
                            <p className="text-muted-foreground mt-1 text-sm">Autonomous Blog Pipeline Engine</p>
                        </div>
                       <div className="inline-flex p-1 bg-muted border border-border rounded-2xl shadow-sm">
    <button
        className={`flex items-center gap-2 min-w-[170px] justify-center px-5 py-2.5 rounded-xl font-medium transition-all ${
            activeTab === "campaigns"
                ? "bg-card shadow-md text-foreground"
                : "text-muted-foreground hover:text-foreground"
        }`}
        onClick={() => setActiveTab("campaigns")}
    >
        <LayoutTemplate className="w-4 h-4" />
        Campaign Builder
    </button>

    <button
        className={`flex items-center gap-2 min-w-[170px] justify-center px-5 py-2.5 rounded-xl font-medium transition-all ${
            activeTab === "settings"
                ? "bg-card shadow-md text-foreground"
                : "text-muted-foreground hover:text-foreground"
        }`}
        onClick={() => setActiveTab("settings")}
    >
        <Settings className="w-4 h-4" />
        Settings
    </button>
</div>
                    </div>

                    {/* ── CAMPAIGN BUILDER TAB ── */}
                    <TabsContent value="campaigns" className="space-y-6">

                        {/* ── Section 1: Audience & Content Settings ── */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-card border-b border-border/40 px-6 sm:px-8 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                <div>
                                    <CardTitle className="flex items-center gap-2 text-xl font-bold text-foreground">
                                        <Rocket className="h-5 w-5 text-indigo-600" /> Campaign Configuration
                                    </CardTitle>
                                    <CardDescription className="text-muted-foreground mt-1">Set your audience, content style, and target pages.</CardDescription>
                                </div>
                                <div className="flex items-center gap-2 px-4 py-2 bg-indigo-50 border border-indigo-100 rounded-full text-sm font-semibold text-indigo-700 shadow-sm shrink-0">
                                    <span className="relative flex h-2.5 w-2.5 mr-1">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-indigo-500"></span>
                                    </span>
                                    Used: {usedThisMonth} / {monthlyLimit}
                                </div>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">

                                {/* Row 1: Target Platform */}
                                <div className="p-6 sm:p-8 border-b border-border/40 bg-muted/10">
                                    <h3 className="text-sm font-semibold text-foreground/80 mb-3">Target Platform</h3>
                                    <div className="flex bg-muted/50 p-1 rounded-2xl w-full max-w-sm">
                                        <button
                                            type="button"
                                            onClick={() => setTargetPlatform("Notion")}
                                            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium transition-all ${targetPlatform === "Notion" ? "bg-card text-indigo-700 shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                                        >
                                            <Image src="/logos/Notion.svg" alt="Notion" width={16} height={16} className="shrink-0" /> Notion
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setTargetPlatform("WordPress")}
                                            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium transition-all ${targetPlatform === "WordPress" ? "bg-card text-indigo-700 shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                                        >
                                            <Image src="/logos/wordpress.png" alt="WordPress" width={16} height={16} className="shrink-0 object-contain" /> WordPress
                                        </button>
                                    </div>
                                </div>

                                {/* Row 2: Location + Template */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-6 sm:p-8">
                                    {/* Location */}
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="text-sm font-semibold text-foreground/80">Target Location</label>
                                            <label className="flex items-center gap-2 cursor-pointer group">
                                                <input
                                                    type="checkbox"
                                                    checked={isGlobal}
                                                    onChange={e => setIsGlobal(e.target.checked)}
                                                    className="h-4 w-4 rounded border-border/80 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                                />
                                                <span className="text-sm text-muted-foreground group-hover:text-foreground flex items-center gap-1.5">
                                                    <Globe className="h-3.5 w-3.5 text-indigo-500" /> Global Audience
                                                </span>
                                            </label>
                                        </div>
                                        {!isGlobal ? (
                                            <Input
                                                value={location}
                                                onChange={e => setLocation(e.target.value)}
                                                placeholder="e.g., New York, NY"
                                                className="bg-muted/30 border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-3 transition-all"
                                            />
                                        ) : (
                                            <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 rounded-xl px-4 py-3">
                                                <Globe className="h-4 w-4 text-indigo-500 shrink-0" />
                                                <span className="text-sm text-indigo-700 font-medium">Targeting worldwide audience — no geo-restriction</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Blog Template */}
                                    <div className="space-y-3">
                                        <label className="text-sm font-semibold text-foreground/80 block">Blog Template</label>
                                        <select
                                            value={templateType}
                                            onChange={e => setTemplateType(e.target.value)}
                                            className="bg-muted/30 border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-3 transition-all"
                                        >
                                            <option value="standard">📝 Standard SEO Blog</option>
                                            <option value="faq">❓ Blog + Detailed FAQ Section</option>
                                            <option value="listicle">📋 Numbered Listicle</option>
                                            <option value="how-to">🔧 Step-by-Step How-To Guide</option>
                                        </select>
                                    </div>
                                </div>

                                {/* Row 2: Tone of Voice + Custom Keyword */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-6 sm:p-8">
                                    <div className="space-y-3">
                                        <label className="text-sm font-semibold text-foreground/80 block">Tone of Voice</label>
                                        <select
                                            value={toneOfVoice}
                                            onChange={e => setToneOfVoice(e.target.value)}
                                            className="bg-muted/30 border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-3 transition-all"
                                        >
                                            <option value="professional">🎩 Professional</option>
                                            <option value="friendly">😊 Friendly & Conversational</option>
                                            <option value="urgent">⚡ Urgent & Persuasive</option>
                                            <option value="humorous">😄 Humorous & Witty</option>
                                        </select>
                                    </div>
                                    <div className="space-y-3">
                                        <div className="flex items-center gap-2">
                                            <label className="text-sm font-semibold text-foreground/80 block">Custom Primary Keyword</label>
                                            <span className="bg-muted text-muted-foreground px-2 py-0.5 rounded-md text-[11px] font-medium tracking-wide uppercase">Optional</span>
                                        </div>
                                        <div className="relative">
                                            <Wand2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/80" />
                                            <Input
                                                value={customKeyword}
                                                onChange={e => setCustomKeyword(e.target.value)}
                                                placeholder="Leave blank — AI will generate keywords"
                                                className="bg-muted/30 border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full py-3 transition-all"
                                                style={{ paddingLeft: "2.5rem" }}
                                            />
                                        </div>
                                        <p className="text-xs text-muted-foreground">If blank, Gemini will auto-generate {articlesToGen} distinct long-tail keyword{articlesToGen > 1 ? "s" : ""}.</p>
                                    </div>
                                </div>

                                {/* Row 3: Target Pages */}
                                <div className="p-6 sm:p-8 space-y-4">
                                    <div>
                                        <h3 className="text-sm font-semibold text-foreground/80">Target Pages</h3>
                                        <p className="text-xs text-muted-foreground mt-0.5">Each page generates a blog that links back to it. Add a description for login-protected pages.</p>
                                    </div>

                                    {/* Horizontal scroll row — max 3 visible, scrolls after that */}
                                    <div className="flex gap-4 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                                        {targetPages.map((page, pIdx) => (
                                            <div
                                                key={pIdx}
                                                className="shrink-0 w-[310px] border border-border rounded-2xl p-4 space-y-3 bg-muted/10 hover:border-indigo-200 transition-colors flex flex-col"
                                            >
                                                {/* Header: number badge + delete */}
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <div className="flex items-center justify-center w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold shrink-0">{pIdx + 1}</div>
                                                        <span className="text-xs font-semibold text-muted-foreground">Target Page</span>
                                                    </div>
                                                    {targetPages.length > 1 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteTargetPage(pIdx)}
                                                            className="text-muted-foreground/60 hover:text-red-400 transition-colors p-1 rounded-lg hover:bg-red-50"
                                                        >
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        </button>
                                                    )}
                                                </div>

                                                {/* URL input */}
                                                <div className="relative">
                                                    <Input
                                                        placeholder="mysite.com/service"
                                                        value={page.page_url}
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            const newP = [...targetPages];
                                                            newP[pIdx].page_url = val;
                                                            newP[pIdx].isAccessible = "loading";
                                                            setTargetPages(newP);

                                                            if (urlTimers[pIdx]) clearTimeout(urlTimers[pIdx]);
                                                            const timer = setTimeout(async () => {
                                                                let formattedUrl = val;
                                                                if (formattedUrl && !formattedUrl.startsWith("http://") && !formattedUrl.startsWith("https://")) {
                                                                    formattedUrl = "https://" + formattedUrl;
                                                                }
                                                                // Regex check for basic validity (has dot, etc)
                                                                const isValid = /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(formattedUrl);
                                                                if (formattedUrl && isValid) {
                                                                    const res = await checkUrlAccessibility(formattedUrl);
                                                                    setTargetPages(prev => {
                                                                        const p = [...prev];
                                                                        if (p[pIdx] && p[pIdx].page_url === val) { // Ensure they haven't typed more
                                                                            p[pIdx].page_url = formattedUrl;
                                                                            p[pIdx].isAccessible = res.accessible;
                                                                        }
                                                                        return p;
                                                                    });
                                                                } else {
                                                                    setTargetPages(prev => {
                                                                        const p = [...prev];
                                                                        if (p[pIdx] && p[pIdx].page_url === val) {
                                                                            p[pIdx].isAccessible = null;
                                                                        }
                                                                        return p;
                                                                    });
                                                                }
                                                            }, 1000);
                                                            setUrlTimers(prev => ({ ...prev, [pIdx]: timer }));
                                                        }}
                                                        className="bg-card border border-border text-foreground text-xs rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 pr-8 transition-all shadow-sm"
                                                    />
                                                    {page.isAccessible === "loading" && <div className="absolute right-3 top-1/2 -translate-y-1/2"><Loader2 className="w-3.5 h-3.5 text-muted-foreground/80 animate-spin" /></div>}
                                                    {page.isAccessible === true && <div className="absolute right-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 bg-green-500 rounded-full shadow-sm shadow-green-500/50" title="Publicly Accessible" />}
                                                    {page.isAccessible === false && <div className={`absolute right-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full shadow-sm ${page.custom_description?.trim() ? "bg-green-500 shadow-green-500/50" : "bg-red-500 shadow-red-500/50"}`} title="Protected Page" />}
                                                </div>

                                                {/* Description textarea */}
                                                <div className="space-y-1">
                                                    <div className="flex items-center justify-between">
                                                        <label className="text-[10px] font-medium text-muted-foreground/80 uppercase tracking-wide">Description <span className="normal-case">(Optional — For protected pages)</span></label>
                                                        {(() => {
                                                            const wc = page.custom_description.trim() === "" ? 0 : page.custom_description.trim().split(/\s+/).length;
                                                            if (wc > 0) {
                                                                const isValid = wc >= 10 && wc <= 150;
                                                                return <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded ${isValid ? "bg-green-50 text-green-600" : "bg-red-50 text-red-600"}`}>{wc} / 150 words</span>;
                                                            }
                                                            return null;
                                                        })()}
                                                    </div>
                                                    <textarea
                                                        rows={2}
                                                        placeholder="Leave blank unless this page requires a login. If protected, describe the page content here..."
                                                        value={page.custom_description}
                                                        onChange={e => {
                                                            const newP = [...targetPages]
                                                            newP[pIdx].custom_description = e.target.value
                                                            setTargetPages(newP)
                                                        }}
                                                        className={`bg-card border text-foreground text-xs rounded-xl focus:ring-2 block w-full p-2 transition-all resize-none shadow-sm ${
                                                            page.custom_description.trim() !== "" && (page.custom_description.trim().split(/\s+/).length < 10 || page.custom_description.trim().split(/\s+/).length > 150)
                                                                ? "border-red-300 focus:ring-red-500 focus:border-red-500" 
                                                                : "border-border focus:ring-indigo-500 focus:border-indigo-500"
                                                        }`}
                                                    />
                                                    {page.isAccessible === false && page.custom_description.trim() === "" && (
                                                        <p className="text-[10px] text-red-500 font-medium">Page is protected or broken. Give description for AI!</p>
                                                    )}
                                                </div>

                                                {/* Features */}
                                                <div className="pl-3 border-l-2 border-indigo-100 space-y-2 flex-1">
                                                    {page.products_or_features.map((feature, fIdx) => (
                                                        <Input
                                                            key={fIdx}
                                                            className="bg-card border border-border text-foreground text-xs rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2 transition-all h-8 shadow-sm"
                                                            placeholder="Product or Feature"
                                                            value={feature}
                                                            onChange={e => handleUpdateFeature(pIdx, fIdx, e.target.value)}
                                                        />
                                                    ))}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleAddFeature(pIdx)}
                                                        className="flex items-center gap-1 text-[11px] font-medium text-indigo-500 hover:text-indigo-700 px-1 py-0.5 hover:bg-indigo-50 rounded-md transition-colors"
                                                    >
                                                        <Plus className="h-3 w-3" /> Add Feature
                                                    </button>
                                                </div>
                                            </div>
                                        ))}

                                        {/* + Add Page — circle with gradient */}
                                        <div className="shrink-0 flex flex-col items-center justify-center gap-2.5 self-center px-4">
                                            <button
                                                type="button"
                                                onClick={handleAddTargetPage}
                                                className="w-16 h-16 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-400/40 hover:shadow-indigo-500/60 hover:scale-110 active:scale-95 transition-all duration-200"
                                            >
                                                <Plus className="h-7 w-7 text-white" />
                                            </button>
                                            <span className="text-xs font-medium text-muted-foreground/80">Add Page</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Row 4: Global Links */}
                                <div className="p-6 sm:p-8 space-y-4">
                                    <div>
                                        <h3 className="text-sm font-semibold text-foreground/80">Global Links Injection</h3>
                                        <p className="text-xs text-muted-foreground mt-0.5">These URLs will be naturally embedded as contextual backlinks in every blog post.</p>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                                        {globalLinks.map((link, lIdx) => (
                                            <div key={lIdx} className="flex gap-2 items-center">
                                                <LinkIcon className="h-4 w-4 text-muted-foreground/80 shrink-0" />
                                                <Input
                                                    className="bg-muted/30 border border-border text-foreground text-xs rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2 h-9 transition-all"
                                                    placeholder="https://yoursite.com/page"
                                                    value={link.url}
                                                    onChange={e => {
                                                        const newL = [...globalLinks]
                                                        newL[lIdx].url = e.target.value
                                                        setGlobalLinks(newL)
                                                    }}
                                                />
                                                <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 hover:bg-red-50 hover:text-red-500 rounded-lg" onClick={() => {
                                                    const newL = [...globalLinks]
                                                    newL.splice(lIdx, 1)
                                                    setGlobalLinks(newL)
                                                }}>
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                    <Button variant="outline" size="sm" onClick={() => setGlobalLinks([...globalLinks, { url: "", anchor: "" }])} className="border-dashed border-border/80 text-muted-foreground hover:text-indigo-700 hover:border-indigo-300 rounded-xl">
                                        <Plus className="h-3.5 w-3.5 mr-1" /> Add Global Link
                                    </Button>
                                </div>

                            </CardContent>
                        </Card>

                        {/* ── Section 2: Campaign Strategy ── */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-muted/10 border-b border-border/40 px-6 py-5">
                                <CardTitle className="flex items-center gap-2 text-lg font-bold text-foreground">
                                    <Clock className="h-5 w-5 text-indigo-600" /> Campaign Strategy
                                </CardTitle>
                                <CardDescription className="text-muted-foreground text-sm mt-1">Control how many articles to generate and when to publish them.</CardDescription>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">

                                {/* Campaign Strategy Dropdown */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 border-b border-border/40">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Topic Strategy</label>
                                        <p className="text-xs text-muted-foreground mt-1.5">How should we handle multiple target pages?</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <div className="inline-flex w-full p-1 bg-muted border border-border rounded-2xl shadow-sm">
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setCampaignStrategy("merge");
                                                }}
                                                className={`relative flex-1 rounded-xl transition-all ${
                                                    campaignStrategy === "merge" ? "shadow-md" : ""
                                                }`}
                                            >
                                                {campaignStrategy === "merge" && (
                                                    <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600" />
                                                )}
                                                <div className={`relative flex items-center justify-center px-5 py-2.5 text-sm font-medium transition-all ${
                                                    campaignStrategy === "merge"
                                                        ? "m-[1.5px] rounded-[10.5px] bg-card text-foreground"
                                                        : "rounded-xl bg-transparent text-muted-foreground hover:text-foreground"
                                                }`}>
                                                    Merge into One <span className="hidden sm:inline font-normal text-xs opacity-70 ml-1">(Cluster topic)</span>
                                                </div>
                                            </button>
                                            
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setCampaignStrategy("separate");
                                                }}
                                                className={`relative flex-1 rounded-xl transition-all ${
                                                    campaignStrategy === "separate" ? "shadow-md" : ""
                                                }`}
                                            >
                                                {campaignStrategy === "separate" && (
                                                    <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600" />
                                                )}
                                                <div className={`relative flex items-center justify-center px-5 py-2.5 text-sm font-medium transition-all ${
                                                    campaignStrategy === "separate"
                                                        ? "m-[1.5px] rounded-[10.5px] bg-card text-foreground"
                                                        : "rounded-xl bg-transparent text-muted-foreground hover:text-foreground"
                                                }`}>
                                                    Separate Articles <span className="hidden sm:inline font-normal text-xs opacity-70 ml-1">(1 per page)</span>
                                                </div>
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {/* Articles to Generate */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Articles to Generate</label>
                                        <p className="text-xs text-muted-foreground mt-1.5">Total number of blog posts to create in this campaign.</p>
                                    </div>
                                    <div className="md:col-span-2 space-y-4">
                                        <div className="flex items-center gap-5">
                                            <input
                                                type="range"
                                                min={1} max={30} step={1}
                                                value={articlesToGen}
                                                onChange={e => setArticlesToGen(Number(e.target.value))}
                                                className="w-full h-2 bg-muted/80 rounded-full appearance-none cursor-pointer accent-indigo-600"
                                            />
                                            <span className="text-2xl font-bold text-indigo-600 w-10 text-center shrink-0">{articlesToGen}</span>
                                        </div>
                                        <div className="flex justify-between text-xs text-muted-foreground/80 px-1">
                                            <span>1 article</span>
                                            <span>10</span>
                                            <span>20</span>
                                            <span>30 articles</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Posting Frequency */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Posting Frequency</label>
                                        <p className="text-xs text-muted-foreground mt-1.5">Drip-schedule your posts or publish them all at once.</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            {[
                                                { value: "post_all_now", label: "Post All Now", icon: "⚡", desc: "All articles queued immediately" },
                                                { value: "1_per_day", label: "1 Per Day", icon: "📅", desc: "One new article each day" },
                                                { value: "2_per_week", label: "2 Per Week", icon: "📆", desc: "Two articles per week" },
                                            ].map(opt => (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    onClick={() => setPostingFrequency(opt.value)}
                                                    className={`p-4 rounded-xl border-2 text-left transition-all ${postingFrequency === opt.value
                                                        ? "border-indigo-500 bg-indigo-50"
                                                        : "border-border bg-card hover:border-border/80"
                                                        }`}
                                                >
                                                    <div className="text-xl mb-1.5">{opt.icon}</div>
                                                    <div className={`text-sm font-semibold ${postingFrequency === opt.value ? "text-indigo-700" : "text-foreground/80"}`}>{opt.label}</div>
                                                    <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                                                </button>
                                            ))}
                                        </div>
                                        {articlesToGen > 1 && postingFrequency !== "post_all_now" && (
                                            <p className="text-xs text-indigo-600 bg-indigo-50 rounded-lg px-3 py-2 mt-3 border border-indigo-100">
                                                📅 {articlesToGen} articles will be scheduled — last post on approx. <strong>{postingFrequency === "1_per_day" ? `Day ${articlesToGen}` : `Week ${Math.ceil(articlesToGen / 2)}`}</strong>
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </CardContent>

                            <CardFooter className="bg-card border-t border-border/40 p-6 sm:px-8 py-6">
                                <Button onClick={isPro ? handleLaunchCampaign : openUpgradeModal} disabled={isPro ? isLaunching : false} className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-semibold rounded-xl px-8 py-3.5 shadow-lg shadow-indigo-600/20 transform transition hover:-translate-y-0.5 w-full flex items-center justify-center text-base gap-2">
                                    {isPro ? (
                                        <>
                                            {isLaunching ? <Loader2 className="h-5 w-5 animate-spin" /> : <Rocket className="h-5 w-5" />}
                                            {isLaunching ? "Generating keywords & queuing jobs..." : `Launch Campaign · ${articlesToGen} Article${articlesToGen > 1 ? "s" : ""}`}
                                        </>
                                    ) : (
                                        <>
                                            <Rocket className="h-5 w-5" />
                                            Need Pro to Launch
                                        </>
                                    )}
                                </Button>
                            </CardFooter>
                        </Card>

                        {/* ── LIVE DASHBOARD CARD ── */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-card border-b border-border/40 px-6 py-5 flex flex-row items-center justify-between">
                                <div>
                                    <CardTitle className="text-lg font-bold text-foreground">Live Activity</CardTitle>
                                    <CardDescription className="text-xs text-muted-foreground">Real-time job status. Click an <span className="text-orange-500 font-semibold">error</span> badge for details.</CardDescription>
                                </div>
                                <Button variant="ghost" size="icon" onClick={fetchJobs} className="h-8 w-8 text-muted-foreground/80 hover:text-foreground/80">
                                    <RefreshCw className="h-4 w-4" />
                                </Button>
                            </CardHeader>
                            <CardContent className="p-0">
                                <div className="relative w-full max-h-[600px] overflow-auto">
                                    <table className="w-full caption-bottom text-sm">
                                        <thead className="bg-muted/30 sticky top-0 z-10">
                                            <tr className="border-b border-border/40">
                                                <th className="h-10 px-5 text-left align-middle font-semibold text-muted-foreground text-xs uppercase tracking-wide">Location / Keyword</th>
                                                <th className="h-10 px-4 text-left align-middle font-semibold text-muted-foreground text-xs uppercase tracking-wide">Scheduled</th>
                                                <th className="h-10 px-4 text-right align-middle font-semibold text-muted-foreground text-xs uppercase tracking-wide">Retries</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-50">
                                            {jobs.length === 0 ? (
                                                <tr>
                                                    <td colSpan={3} className="p-10 text-center text-muted-foreground/80 text-sm">No jobs yet — launch a campaign above</td>
                                                </tr>
                                            ) : (
                                                jobs.map((job) => (
                                                    <tr key={job.id} className="hover:bg-muted/30/70 transition-colors">
                                                        <td className="px-5 py-4 align-middle">
                                                            <div className="font-medium text-sm text-foreground truncate max-w-[200px]">
                                                                {job.is_global ? "🌍 Global" : (job.seo_campaigns?.location || "N/A")}
                                                            </div>
                                                            {job.target_keyword && (
                                                                <div className="text-xs text-muted-foreground mt-0.5 truncate max-w-[240px]">{job.target_keyword}</div>
                                                            )}
                                                            {getStatusBadge(job)}
                                                        </td>
                                                        <td className="px-4 py-4 align-middle">
                                                            {job.publish_date ? (
                                                                <span className="text-xs text-muted-foreground">{new Date(job.publish_date).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
                                                            ) : <span className="text-xs text-muted-foreground/60">—</span>}
                                                        </td>
                                                        <td className="px-4 py-4 align-middle text-right font-mono text-xs text-muted-foreground/80">
                                                            {job.retry_count}
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </CardContent>
                        </Card>
                    </TabsContent>

                    {/* ── SETTINGS TAB ── */}
                    <TabsContent value="settings" className="space-y-8 max-w-4xl mx-auto pb-8">

                        {/* 1. AI Content Generation */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-muted/10 border-b border-border/40 px-6 py-5">
                                <CardTitle className="flex items-center gap-2 text-lg font-bold text-foreground">
                                    <Image src="/logos/gemini-color.svg" alt="Gemini" width={20} height={20} className="shrink-0 object-contain" /> AI Content Generation
                                </CardTitle>
                                <CardDescription className="text-muted-foreground text-sm mt-1">Configure your primary and fallback Gemini API keys.</CardDescription>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">
                                {/* Gemini Key 1 */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Primary Key</label>
                                        <span className="inline-block mt-1.5 bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-md text-[11px] font-medium tracking-wide uppercase">Required</span>
                                    </div>
                                    <div className="md:col-span-2 space-y-4">
                                        <div className="flex gap-3">
                                            <Input
                                                type="password"
                                                value={geminiKey1}
                                                onChange={e => setGeminiKey1(e.target.value)}
                                                placeholder="AIzaSy..."
                                                className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                            />
                                            <Button variant="outline" onClick={handleTestGemini} disabled={isTesting} className="h-[42px] px-5 rounded-xl border-border hover:bg-muted/30">
                                                {isTesting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
                                            </Button>
                                        </div>
                                        <label className="flex items-center gap-2.5 cursor-pointer group w-fit">
                                            <input
                                                type="checkbox"
                                                checked={isKey1Paid}
                                                onChange={() => handlePaidToggle(1, isKey1Paid, setIsKey1Paid)}
                                                className="h-4 w-4 rounded border-border/80 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                            />
                                            <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">
                                                Paid Key <span className="bg-amber-50 text-amber-600 px-2 py-0.5 rounded-md text-[11px] font-medium ml-1.5 tracking-wide uppercase">Unlocks Pro Models</span>
                                            </span>
                                        </label>
                                        {isKey1Paid && (
                                            <p className="text-xs text-amber-700 bg-amber-50/50 rounded-lg p-3 border border-amber-200/50">
                                                ⚠ Paid mode active — Pro models will be used. Ensure billing is enabled on your Google Cloud project.
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {/* Gemini Key 2 */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Fallback Key</label>
                                        <span className="inline-block mt-1.5 bg-muted text-muted-foreground px-2 py-0.5 rounded-md text-[11px] font-medium tracking-wide uppercase">Optional</span>
                                    </div>
                                    <div className="md:col-span-2 space-y-4">
                                        <Input
                                            type="password"
                                            value={geminiKey2}
                                            onChange={e => setGeminiKey2(e.target.value)}
                                            placeholder="AIzaSy... (leave blank to disable fallback)"
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                        <label className="flex items-center gap-2.5 cursor-pointer group w-fit">
                                            <input
                                                type="checkbox"
                                                checked={isKey2Paid}
                                                onChange={() => handlePaidToggle(2, isKey2Paid, setIsKey2Paid)}
                                                className="h-4 w-4 rounded border-border/80 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                                disabled={!geminiKey2}
                                            />
                                            <span className={`text-sm transition-colors ${!geminiKey2 ? 'text-muted-foreground/80' : 'text-muted-foreground group-hover:text-foreground'}`}>
                                                Paid Key <span className="bg-amber-50 text-amber-600 px-2 py-0.5 rounded-md text-[11px] font-medium ml-1.5 tracking-wide uppercase">Unlocks Pro Models</span>
                                            </span>
                                        </label>
                                        <p className="text-sm text-muted-foreground">
                                            If Key 1 exhausts all models (quota / rate limit), the worker automatically retries with this key.
                                        </p>
                                        {isKey2Paid && geminiKey2 && (
                                            <p className="text-xs text-amber-700 bg-amber-50/50 rounded-lg p-3 border border-amber-200/50">
                                                ⚠ Paid mode active on fallback key — Pro models will be used.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </CardContent>
                        </Card>

                        {/* 2. Publishing & Notion */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-muted/10 border-b border-border/40 px-6 py-5">
                                <CardTitle className="flex items-center gap-2 text-lg font-bold text-foreground">
                                    <Image src="/logos/Notion.svg" alt="Notion" width={20} height={20} className="shrink-0 object-contain" /> Notion Publishing
                                </CardTitle>
                                <CardDescription className="text-muted-foreground text-sm mt-1">Generated blogs are published directly to your Notion database.</CardDescription>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Integration Token</label>
                                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">Found under Notion Settings → Integrations.</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <Input
                                            type="password"
                                            value={notionApiKey}
                                            onChange={e => setNotionApiKey(e.target.value)}
                                            placeholder="secret_xxxxxxxxxxxxxxxxxxxx"
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Database ID</label>
                                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">The 32-character ID from your Notion DB URL.</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <Input
                                            value={notionDbId}
                                            onChange={e => setNotionDbId(e.target.value)}
                                            placeholder="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                    </div>
                                </div>
                                <div className="p-6 sm:px-8 border-t border-border/40 flex justify-end">
                                    <Button variant="outline" onClick={handleVerifyNotion} disabled={isTestingNotion} className="rounded-xl px-5 h-[42px] border-border hover:bg-muted/30 text-sm font-medium">
                                        {isTestingNotion ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                                        Verify Connection
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>

                        {/* 3. WordPress Publishing */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-muted/10 border-b border-border/40 px-6 py-5">
                                <CardTitle className="flex items-center gap-2 text-lg font-bold text-foreground">
                                    <Image src="/logos/wordpress.png" alt="WordPress" width={20} height={20} className="shrink-0 object-contain" /> WordPress Publishing
                                </CardTitle>
                                <CardDescription className="text-muted-foreground text-sm mt-1">Configure your WordPress site details for direct posting via REST API.</CardDescription>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Site URL</label>
                                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">E.g., https://mysite.com</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <Input
                                            type="url"
                                            value={wpUrl}
                                            onChange={e => setWpUrl(e.target.value)}
                                            placeholder="https://..."
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Username</label>
                                    </div>
                                    <div className="md:col-span-2">
                                        <Input
                                            value={wpUsername}
                                            onChange={e => setWpUsername(e.target.value)}
                                            placeholder="admin"
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all shadow-sm"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Application Password</label>
                                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">Generate this in WP Admin under Users {'>'} Profile.</p>
                                    </div>
                                    <div className="md:col-span-2">
                                        <Input
                                            type="password"
                                            value={wpAppPassword}
                                            onChange={e => setWpAppPassword(e.target.value)}
                                            placeholder="xxxx xxxx xxxx xxxx xxxx xxxx"
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                    </div>
                                </div>
                                <div className="p-6 sm:px-8 border-t border-border/40 flex justify-end">
                                    <Button variant="outline" onClick={handleVerifyWp} disabled={isTestingWp} className="rounded-xl px-5 h-[42px] border-border hover:bg-muted/30 text-sm font-medium">
                                        {isTestingWp ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                                        Verify Connection
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>

                        {/* 4. Media & SEO Indexing */}
                        <Card className="bg-card rounded-2xl shadow-sm border border-border/60 overflow-hidden">
                            <CardHeader className="bg-muted/10 border-b border-border/40 px-6 py-5">
                                <CardTitle className="text-lg font-bold text-foreground">Media & Advanced SEO</CardTitle>
                                <CardDescription className="text-muted-foreground text-sm mt-1">Optional capabilities for rich media and faster indexing.</CardDescription>
                            </CardHeader>
                            <CardContent className="p-0 divide-y divide-gray-100">
                                {/* Pexels */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Pexels API Key</label>
                                        <span className="inline-block mt-1.5 bg-muted text-muted-foreground px-2 py-0.5 rounded-md text-[11px] font-medium tracking-wide uppercase">Optional</span>
                                    </div>
                                    <div className="md:col-span-2 space-y-3">
                                        <Input
                                            type="password"
                                            value={pexelsApiKey}
                                            onChange={e => setPexelsApiKey(e.target.value)}
                                            placeholder="Enter your Pexels API key..."
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all font-mono shadow-sm"
                                        />
                                        <p className="text-sm text-muted-foreground leading-relaxed">
                                            When set, the worker fetches 2 real photos per article instead of AI-generated images.
                                            Get a free key at <a href="https://www.pexels.com/api/" target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:text-indigo-700 font-medium hover:underline">pexels.com/api</a>.
                                        </p>
                                    </div>
                                </div>
                                {/* Target Base URL */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors border-t border-border/40">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">Target Base URL</label>
                                        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">The base URL of your blog where articles are published (e.g. https://domain.com/blog/).</p>
                                    </div>
                                    <div className="md:col-span-2 space-y-3">
                                        <div className="flex gap-3">
                                            <Input
                                                type="url"
                                                value={targetBaseUrl}
                                                onChange={e => setTargetBaseUrl(e.target.value)}
                                                placeholder="https://yoursite.com/blog"
                                                className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-2.5 transition-all shadow-sm"
                                            />
                                            <Button variant="outline" onClick={handleVerifyBaseUrl} disabled={isTestingBaseUrl} className="rounded-xl px-5 border-border hover:bg-muted/30 text-sm font-medium shrink-0">
                                                {isTestingBaseUrl ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                                                Verify
                                            </Button>
                                        </div>
                                        <p className="text-sm text-muted-foreground">
                                            This is concatenated with the article slug for Google Indexing API.
                                        </p>
                                    </div>
                                </div>
                                {/* GCP Indexing */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 sm:p-8 hover:bg-muted/10 transition-colors border-t border-border/40">
                                    <div>
                                        <label className="text-sm font-semibold text-foreground block">GCP Indexing API JSON</label>
                                        <span className="inline-block mt-1.5 bg-muted text-muted-foreground px-2 py-0.5 rounded-md text-[11px] font-medium tracking-wide uppercase">Optional</span>
                                    </div>
                                    <div className="md:col-span-2 space-y-3">
                                        <textarea
                                            className="bg-card border border-border text-foreground text-sm rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 block w-full p-3 transition-all font-mono min-h-[140px] shadow-sm"
                                            value={settings.gcp_indexing_json}
                                            onChange={e => setSettings({ ...settings, gcp_indexing_json: e.target.value })}
                                            placeholder='{"type": "service_account", "project_id": "...", ...}'
                                        />
                                        <p className="text-sm text-muted-foreground">
                                            Automatically pings Google Indexing API upon successful publishing to Notion.
                                        </p>
                                    </div>
                                </div>
                            </CardContent>
                        </Card>

                        <div className="flex justify-end pt-4 pb-12">
                            <Button onClick={handleSaveSettings} disabled={isSaving} className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-medium rounded-xl px-8 py-4 text-base shadow-lg shadow-indigo-600/20 transform transition hover:-translate-y-0.5 w-full sm:w-auto flex items-center justify-center">
                                {isSaving && <Loader2 className="mr-3 h-5 w-5 animate-spin" />}
                                Save All Settings
                            </Button>
                        </div>
                    </TabsContent>
                </Tabs>
            </div>
        </div>
    )
}
