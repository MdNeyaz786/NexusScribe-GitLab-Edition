-- Supabase Database Schema for Auto-Blogger
-- Run this in your new Supabase Project's SQL Editor

-- 1. Create SEO Settings Table
CREATE TABLE IF NOT EXISTS public.seo_settings (
    user_id TEXT PRIMARY KEY,
    gemini_key_1 TEXT,
    is_key_1_paid BOOLEAN DEFAULT false,
    gemini_key_2 TEXT,
    is_key_2_paid BOOLEAN DEFAULT false,
    notion_api_key TEXT,
    notion_database_id TEXT,
    wp_url TEXT,
    wp_username TEXT,
    wp_app_password TEXT,
    pexels_api_key TEXT,
    target_base_url TEXT,
    gcp_indexing_json JSONB,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 2. Create SEO Campaigns Table
CREATE TABLE IF NOT EXISTS public.seo_campaigns (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id TEXT NOT NULL,
    location TEXT,
    template_type TEXT DEFAULT 'standard',
    target_pages JSONB DEFAULT '[]'::jsonb,
    global_links JSONB DEFAULT '[]'::jsonb,
    used_keywords JSONB DEFAULT '[]'::jsonb,
    current_link_index INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 3. Create SEO Jobs Table
CREATE TABLE IF NOT EXISTS public.seo_jobs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id TEXT NOT NULL,
    campaign_id UUID REFERENCES public.seo_campaigns(id) ON DELETE CASCADE,
    status TEXT DEFAULT 'pending',
    retry_count INTEGER DEFAULT 0,
    error_details TEXT,
    template_type TEXT DEFAULT 'standard',
    target_keyword TEXT,
    tone_of_voice TEXT DEFAULT 'professional',
    is_global BOOLEAN DEFAULT false,
    target_platform TEXT DEFAULT 'Notion',
    custom_description TEXT,
    publish_date TIMESTAMP WITH TIME ZONE,
    current_step INTEGER DEFAULT 1,
    state_payload JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- Optional: Create indexes for faster querying by the background worker
CREATE INDEX IF NOT EXISTS idx_seo_jobs_status ON public.seo_jobs(status);
CREATE INDEX IF NOT EXISTS idx_seo_jobs_user_id ON public.seo_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_seo_jobs_publish_date ON public.seo_jobs(publish_date);

-- Optional: Enable Row Level Security (RLS) if required
ALTER TABLE public.seo_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seo_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seo_jobs ENABLE ROW LEVEL SECURITY;

-- Note: Depending on your auth setup (e.g. Clerk), you might need to create RLS policies here.
-- For a hackathon where a service role key is used in the backend, RLS policies are bypassed.
