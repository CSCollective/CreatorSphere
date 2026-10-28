// Project templates: each is { label, files: { "path": "content" } }.
// {{name}} is replaced with the project name when a project is created.

const claudeMd = (kind, extra = "") => `# {{name}}

${kind}

## Working rules
- Keep changes small and focused; explain what you changed.
- Run the project's tests/build after edits when possible.
- Never commit secrets. Use .env (gitignored) and keep .env.example up to date.
${extra}`;

const gitignore = `node_modules
dist
.env
.DS_Store
`;

export const templates = {
  "static-site": {
    label: "Static website (HTML/CSS/JS)",
    files: {
      "index.html": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{name}}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
    <h1>{{name}}</h1>
    <p>Edit me.</p>
  </main>
  <script src="main.js"></script>
</body>
</html>
`,
      "style.css": `body { font-family: system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; }
`,
      "main.js": `console.log("{{name}} loaded");\n`,
      "CLAUDE.md": claudeMd("A static website. Preview with `npx serve .`."),
      ".gitignore": gitignore,
    },
  },

  "vite-react": {
    label: "Vite + React + TypeScript",
    files: {
      "package.json": `{
  "name": "{{name}}",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": { "dev": "vite", "build": "tsc && vite build", "preview": "vite preview" },
  "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1" },
  "devDependencies": {
    "@types/react": "^18.3.3",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.1",
    "typescript": "^5.5.3",
    "vite": "^5.4.0"
  }
}
`,
      "vite.config.ts": `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ plugins: [react()] });
`,
      "tsconfig.json": `{
  "compilerOptions": {
    "target": "ES2020", "lib": ["ES2020", "DOM"], "module": "ESNext",
    "moduleResolution": "bundler", "jsx": "react-jsx", "strict": true,
    "noEmit": true, "skipLibCheck": true
  },
  "include": ["src"]
}
`,
      "index.html": `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>{{name}}</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>
`,
      "src/main.tsx": `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
createRoot(document.getElementById("root")!).render(<App />);
`,
      "src/App.tsx": `export default function App() {
  return <h1>{{name}}</h1>;
}
`,
      "CLAUDE.md": claudeMd("A Vite + React + TypeScript app.", "- Run `npm install` then `npm run dev`.\n- Prefer function components and hooks."),
      ".gitignore": gitignore,
    },
  },

  "cloudflare-worker": {
    label: "Cloudflare Worker (TypeScript)",
    files: {
      "package.json": `{
  "name": "{{name}}",
  "private": true,
  "scripts": { "dev": "wrangler dev", "deploy": "wrangler deploy" },
  "devDependencies": { "wrangler": "^3.80.0", "typescript": "^5.5.3", "@cloudflare/workers-types": "^4.20240909.0" }
}
`,
      "wrangler.toml": `name = "{{name}}"
main = "src/index.ts"
compatibility_date = "2024-09-23"
`,
      "tsconfig.json": `{
  "compilerOptions": {
    "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler",
    "types": ["@cloudflare/workers-types"], "strict": true, "noEmit": true, "skipLibCheck": true
  },
  "include": ["src"]
}
`,
      "src/index.ts": `export default {
  async fetch(request: Request): Promise<Response> {
    return new Response("Hello from {{name}}");
  },
};
`,
      "CLAUDE.md": claudeMd("A Cloudflare Worker. Develop with `npx wrangler dev`; deploy with `npx wrangler deploy`.", "- Secrets go in `wrangler secret put`, never in wrangler.toml."),
      ".gitignore": gitignore + ".wrangler\n.dev.vars\n",
    },
  },

  "node-api-supabase": {
    label: "Node API + Supabase",
    files: {
      "package.json": `{
  "name": "{{name}}",
  "private": true,
  "type": "module",
  "scripts": { "dev": "node --watch src/index.js", "start": "node src/index.js" },
  "dependencies": { "@supabase/supabase-js": "^2.45.0", "dotenv": "^16.4.5" }
}
`,
      ".env.example": `SUPABASE_URL=\nSUPABASE_ANON_KEY=\nPORT=3000\n`,
      "src/index.js": `import "dotenv/config";
import http from "node:http";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.SUPABASE_URL ?? "", process.env.SUPABASE_ANON_KEY ?? "");

http.createServer(async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, app: "{{name}}", supabaseConfigured: Boolean(process.env.SUPABASE_URL) }));
}).listen(process.env.PORT || 3000, () => console.log("listening"));
`,
      "supabase/migrations/.gitkeep": "",
      "CLAUDE.md": claudeMd("A Node API using Supabase.", "- Schema changes go in `supabase/migrations/` as SQL files.\n- Always enable RLS on new tables and write policies."),
      ".gitignore": gitignore,
    },
  },

  "expo-app": {
    label: "Expo (React Native) app",
    files: {
      "package.json": `{
  "name": "{{name}}",
  "version": "1.0.0",
  "main": "expo-router/entry",
  "scripts": { "start": "expo start", "android": "expo start --android" },
  "dependencies": {
    "expo": "~51.0.0",
    "expo-router": "~3.5.0",
    "expo-status-bar": "~1.12.1",
    "react": "18.2.0",
    "react-native": "0.74.5"
  },
  "devDependencies": { "typescript": "^5.3.0", "@types/react": "~18.2.79" }
}
`,
      "app.json": `{ "expo": { "name": "{{name}}", "slug": "{{name}}", "scheme": "{{name}}", "plugins": ["expo-router"] } }\n`,
      "tsconfig.json": `{ "extends": "expo/tsconfig.base", "compilerOptions": { "strict": true } }\n`,
      "app/_layout.tsx": `import { Stack } from "expo-router";
export default function Layout() { return <Stack />; }
`,
      "app/index.tsx": `import { Text, View } from "react-native";
export default function Home() {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text>{{name}}</Text></View>;
}
`,
      "CLAUDE.md": claudeMd("An Expo Router (React Native) app.", "- Run `npm install` then `npx expo start`.\n- Check the Expo SDK version before adding native modules."),
      ".gitignore": gitignore + ".expo\n",
    },
  },

  "android-kotlin": {
    label: "Android (Kotlin + Jetpack Compose)",
    files: {
      "CLAUDE.md": claudeMd("Native Android app in Kotlin with Jetpack Compose.", `
## Setup
- This folder starts empty on purpose. First task: ask Claude to scaffold a Gradle (Kotlin DSL) single-activity Compose app named {{name}} that Android Studio can open and build.
- Build: ./gradlew assembleDebug   Install: ./gradlew installDebug
- Prefer Material 3, ViewModel + StateFlow, and a single Activity.
`),
      ".gitignore": `.gradle\nbuild\nlocal.properties\n.idea\n*.iml\n.DS_Store\n`,
      "README.md": "# {{name}}\n\nNative Android app. Open this folder in Android Studio once Claude has scaffolded it.\n",
    },
  },
  blank: {
    label: "Blank project",
    files: {
      "README.md": "# {{name}}\n",
      "CLAUDE.md": claudeMd("Describe the project here."),
      ".gitignore": gitignore,
    },
  },
};
