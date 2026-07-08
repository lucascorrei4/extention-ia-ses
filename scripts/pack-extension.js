/**
 * pack-extension.js
 * 
 * Gera um arquivo ZIP pronto para distribuição da extensão.
 * O cliente só precisa extrair o ZIP e apontar o Chrome para a pasta extraída.
 * 
 * Uso: npm run pack
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const distDir = path.resolve(__dirname, '..', 'dist');
const outputDir = path.resolve(__dirname, '..', 'release');
const zipName = 'Auxiliar-IA-SES.zip';
const outputPath = path.join(outputDir, zipName);

// Verify dist exists
if (!fs.existsSync(distDir)) {
  console.error('❌ A pasta /dist não existe. Execute "npm run build" primeiro.');
  process.exit(1);
}

// Verify manifest.json exists inside dist
if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('❌ manifest.json não encontrado dentro de /dist.');
  process.exit(1);
}

// Create release directory
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// Remove old ZIP if it exists
if (fs.existsSync(outputPath)) {
  fs.unlinkSync(outputPath);
}

// Use PowerShell to create a clean ZIP from the CONTENTS of dist
// This way, when extracted, manifest.json is at the root of the extracted folder
console.log('📦 Compactando extensão...');
try {
  execSync(
    `powershell -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${outputPath}' -Force"`,
    { stdio: 'inherit' }
  );
  
  const stats = fs.statSync(outputPath);
  const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
  
  console.log(`✅ ZIP gerado com sucesso!`);
  console.log(`📁 Arquivo: ${outputPath}`);
  console.log(`📏 Tamanho: ${sizeMB} MB`);
  console.log('');
  console.log('📋 Instruções para o cliente:');
  console.log('   1. Baixe o arquivo "Auxiliar-IA-SES.zip"');
  console.log('   2. Clique com botão direito → "Extrair Tudo..."');
  console.log('   3. No Chrome, acesse chrome://extensions');
  console.log('   4. Ative "Modo do desenvolvedor"');
  console.log('   5. Clique "Carregar sem compactação"');
  console.log('   6. Selecione a pasta extraída (que contém manifest.json)');
} catch (err) {
  console.error('❌ Erro ao criar ZIP:', err.message);
  process.exit(1);
}
