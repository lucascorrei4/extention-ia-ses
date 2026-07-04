const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const DIR_OUT = path.join(__dirname, '../out');
const DIR_DIST = path.join(__dirname, '../dist');

// Helper to copy folder recursively
function copyFolderSync(from, to) {
  if (!fs.existsSync(from)) return;
  if (!fs.existsSync(to)) {
    fs.mkdirSync(to, { recursive: true });
  }
  
  const elements = fs.readdirSync(from);
  for (const element of elements) {
    const fromPath = path.join(from, element);
    const toPath = path.join(to, element);
    
    if (fs.lstatSync(fromPath).isDirectory()) {
      copyFolderSync(fromPath, toPath);
    } else {
      fs.copyFileSync(fromPath, toPath);
    }
  }
}

// Helper to recursively search and replace in text files
function replaceInFiles(dir, search, replace) {
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);
    
    if (stat.isDirectory()) {
      replaceInFiles(filePath, search, replace);
    } else if (stat.isFile() && /\.(html|js|css|json)$/.test(file)) {
      let content = fs.readFileSync(filePath, 'utf8');
      if (content.includes(search)) {
        content = content.split(search).join(replace);
        fs.writeFileSync(filePath, content, 'utf8');
      }
    }
  }
}

// Helper to extract inline scripts into an external JS file to satisfy chrome CSP (Manifest V3)
function extractInlineScripts(htmlPath, jsOutputPath) {
  if (!fs.existsSync(htmlPath)) return;
  
  let html = fs.readFileSync(htmlPath, 'utf8');
  
  // Match script tags without src attribute
  const scriptRegex = /<script(?![^>]*src)([^>]*)>([\s\S]*?)<\/script>/gi;
  
  let match;
  let inlineCodes = [];
  
  while ((match = scriptRegex.exec(html)) !== null) {
    const code = match[2];
    inlineCodes.push(code);
  }
  
  if (inlineCodes.length === 0) {
    console.log('⚠️ Nenhum script inline encontrado para extração.');
    return;
  }
  
  // Write the combined codes to external js file
  const combinedCode = inlineCodes.join('\n;\n');
  fs.writeFileSync(jsOutputPath, combinedCode, 'utf8');
  console.log(`⚡ Extraído ${inlineCodes.length} scripts inline para: ${path.basename(jsOutputPath)}`);
  
  // Replace the first inline script tag with a script tag pointing to next-init.js
  // and delete the other inline script tags.
  let isFirst = true;
  const cleanedHtml = html.replace(scriptRegex, () => {
    if (isFirst) {
      isFirst = false;
      return `<script src="./next-init.js"></script>`;
    }
    return '';
  });
  
  fs.writeFileSync(htmlPath, cleanedHtml, 'utf8');
  console.log(`📄 Scripts inline removidos e linkados com sucesso em ${path.basename(htmlPath)}.`);
}

function build() {
  console.log('🏁 Iniciando empacotamento da extensão...');

  // 1. Clean and recreate dist
  if (fs.existsSync(DIR_DIST)) {
    fs.rmSync(DIR_DIST, { recursive: true, force: true });
    console.log('🧹 Pasta /dist antiga limpa.');
  }
  fs.mkdirSync(DIR_DIST, { recursive: true });

  // 2. Copy Next.js exported web assets from /out to /dist
  if (!fs.existsSync(DIR_OUT)) {
    console.error('❌ Erro: Pasta /out não encontrada. Rode "npm run build:web" antes.');
    process.exit(1);
  }
  copyFolderSync(DIR_OUT, DIR_DIST);
  console.log('📦 Arquivos Next.js copiados.');

  // Load NEXT_PUBLIC_WEBHOOK_URL from .env file
  const envPath = path.join(__dirname, '../.env');
  let nextPublicWebhookUrl = 'https://agents.n8n.bizaigpt.com/webhook/ia-ses-webhook';
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    const match = envContent.match(/NEXT_PUBLIC_WEBHOOK_URL\s*=\s*(.+)/);
    if (match) {
      nextPublicWebhookUrl = match[1].trim();
    }
  }
  console.log(`🌐 Usando Webhook URL da Extensão: ${nextPublicWebhookUrl}`);

  // 3. Compile Chrome extension background.ts and content.ts with esbuild
  console.log('⚙️ Compilando TypeScript da extensão com esbuild...');
  try {
    esbuild.buildSync({
      entryPoints: [
        path.join(__dirname, '../src/extension/background.ts'),
        path.join(__dirname, '../src/extension/content.ts')
      ],
      outdir: DIR_DIST,
      bundle: true,
      minify: true,
      sourcemap: false,
      target: ['chrome100'],
      platform: 'browser',
      define: {
        'process.env.NEXT_PUBLIC_WEBHOOK_URL': JSON.stringify(nextPublicWebhookUrl)
      }
    });
    console.log('⚡ background.ts e content.ts compilados.');
  } catch (err) {
    console.error('❌ Erro na compilação do esbuild:', err);
    process.exit(1);
  }

  // 4. Copy Extension Manifest and Content CSS
  fs.copyFileSync(
    path.join(__dirname, '../src/extension/manifest.json'),
    path.join(DIR_DIST, 'manifest.json')
  );
  fs.copyFileSync(
    path.join(__dirname, '../src/extension/content.css'),
    path.join(DIR_DIST, 'content.css')
  );
  console.log('📄 manifest.json e content.css copiados.');

  // 5. Post-Process: Rename _next/ to next/ for Chrome Extension compatibility
  const nextFolderOld = path.join(DIR_DIST, '_next');
  const nextFolderNew = path.join(DIR_DIST, 'next');
  
  if (fs.existsSync(nextFolderOld)) {
    fs.renameSync(nextFolderOld, nextFolderNew);
    console.log('🔄 Diretório _next renomeado para next.');
  }

  // Replace text references recursively in html, js, and css
  replaceInFiles(DIR_DIST, '_next/', 'next/');
  replaceInFiles(DIR_DIST, '_next', 'next'); // Safely check for other occurrences
  
  // 6. Post-Process: Extract inline scripts from HTML files to satisfy Chrome CSP
  const htmlPath = path.join(DIR_DIST, 'index.html');
  const jsOutputPath = path.join(DIR_DIST, 'next-init.js');
  extractInlineScripts(htmlPath, jsOutputPath);
  
  console.log('✨ Extensão montada com sucesso na pasta /dist! Pronto para carregar no Chrome.');
}

build();
