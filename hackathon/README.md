# NexusLead Auto-Blogger Showcase (Hackathon Edition)

Welcome to the **Auto-Blogger** feature module! This directory isolates all the core files responsible for the autonomous AI blog generation pipeline. It demonstrates how we take a user's input, intelligently generate high-quality SEO-optimized content with dynamic image placement, and autonomously publish it to external platforms like WordPress or Notion.

## Architecture & Flow
This feature is divided into 4 key components:

### 1. Frontend UI (`frontend-ui/page.tsx`)
- **What it does:** This is the client-facing dashboard where users configure their SEO campaign.
- **How it works:** It captures user inputs such as target keywords, target URLs (for backlinks), tone of voice, article style, and language/location targeting. It sends this payload to the backend Next.js actions.

### 2. Backend Actions (`backend-actions/actions.ts`)
- **What it does:** This is the server-side API (Next.js Server Actions) that processes the frontend data, performs validations, checks API usage limits, and safely stores the campaign in our Supabase Database.
- **How it works:** Instead of making the user wait for a 2-minute AI generation process, this file acts as a Job Scheduler. It generates long-tail keywords dynamically using the Gemini API and breaks the user's campaign into individual row entries (Jobs) inside the `seo_jobs` Supabase table. It then returns a success response to the user instantly.

### 3. AI Cloudflare Worker (`cloudflare-ai-worker/index.ts`)
- **What it does:** This is the **Brain** of the operation. It's a serverless background worker hosted on Cloudflare that runs autonomously on a cron schedule.
- **How it works:** 
  - **Fetching Jobs:** Every few minutes, it wakes up and looks for "pending" jobs in Supabase.
  - **Scraping Context:** It scrapes the user's target website to gather deep factual context for the AI.
  - **Images & Keywords:** It fetches 'People Also Ask' questions for SEO and pulls high-quality stock photos natively via the Pexels API.
  - **AI Generation (Gemini):** It dynamically builds a massive prompt for Google's Gemini Flash/Pro models. We specifically instruct the AI on where to place the images (e.g., Image 1 right after H2, Image 2 after paragraphs) to make the formatting flawless and human-like.
  - **Publishing & Indexing:** Finally, it takes the generated HTML and uses standard REST API protocols to publish the live post straight to the user's connected WordPress or Notion database. It even pings the Google Cloud Indexing API to get the new blog indexed immediately!

### 4. Blog Renderer (`blog-renderer/page.tsx`)
- **What it does:** This is how we render the final generated blog on our own Next.js frontend website.
- **How it works:** It pulls the content natively from the WordPress API. The UI uses Tailwind CSS and the `@tailwindcss/typography` plugin to beautifully format the raw HTML output provided by Gemini. Global classes ensure all AI-injected images have premium border-radiuses and shadows.

## Why this is impressive for a Hackathon?
1. **Asynchronous Architecture:** By utilizing a Cloudflare Worker CRON job, the system never times out or blocks the main Next.js server.
2. **Dynamic DOM Prompting:** Gemini is not just writing text; it's actively acting as a web developer by injecting `<img>` tags and strategically placing `<a href>` backlinks mid-sentence.
3. **Cross-Platform Integration:** The code natively bridges Supabase, Google Gemini API, Pexels API, WordPress REST API, and the Notion API—all in one cohesive background pipeline.

---

## Installation & Setup Guide
If you are moving this into a completely new folder/project, follow these steps to make it work flawlessly:

### 1. Database Setup (Supabase)
Create a new Supabase project and run the SQL commands provided in the `schema.sql` file in the SQL Editor. This will create the required tables:
- `seo_settings`
- `seo_campaigns`
- `seo_jobs`

### 2. Required NPM Packages
Install the core functionality packages in your Next.js project:
\`\`\`bash
npm install @supabase/supabase-js @google/generative-ai cheerio
\`\`\`

### 3. Tailwind Typography Plugin
To make the blog render beautifully (in `blog-renderer/page.tsx`), install the typography plugin:
\`\`\`bash
npm install -D @tailwindcss/typography
\`\`\`

### 4. UI Components (Shadcn)
The frontend UI (`frontend-ui/page.tsx`) uses Shadcn UI components. Initialize Shadcn and install the necessary components:
\`\`\`bash
npx shadcn@latest init
npx shadcn@latest add button input select textarea toast label
\`\`\`

### 5. Cloudflare Worker Setup
For the backend AI logic to run, deploy the Cloudflare worker from its directory:
\`\`\`bash
cd cloudflare-ai-worker
npm init -y
npm install -D wrangler @cloudflare/workers-types typescript
npm install @google/generative-ai @supabase/supabase-js cheerio
npm run deploy
\`\`\`
*(Make sure you have your `wrangler.toml` configured and you add your `SUPABASE_SERVICE_KEY` securely via the Cloudflare dashboard).*
