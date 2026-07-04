// Content Script - DOM Scraper, SEI Crawler, and Action Executor (Multi-Frame Aware)

// Convert blob to base64 helper
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64data = reader.result as string;
      const base64 = base64data.split(',')[1]; // Remove header "data:...;base64,"
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ==========================================
// ROLE A: TOP WINDOW (Sidebar & Bubble Ingestion)
// ==========================================
if (window.top === window.self) {
  let sidebarHost: HTMLDivElement | null = null;
  let sidebarContainer: HTMLDivElement | null = null;
  let isSidebarOpen = false;

  const initSidebar = () => {
    if (document.getElementById('ia-ses-sidebar-root')) return;

    // Create host element
    sidebarHost = document.createElement('div');
    sidebarHost.id = 'ia-ses-sidebar-root';
    sidebarHost.style.position = 'fixed';
    sidebarHost.style.zIndex = '2147483647'; // Top layer
    sidebarHost.style.top = '0';
    sidebarHost.style.right = '0';
    document.body.appendChild(sidebarHost);

    // Attach Shadow DOM to insulate styles
    const shadow = sidebarHost.attachShadow({ mode: 'open' });

    // Injected Stylesheet Link
    const styleLink = document.createElement('link');
    styleLink.rel = 'stylesheet';
    styleLink.href = chrome.runtime.getURL('content.css');
    shadow.appendChild(styleLink);

    // Sidebar container
    sidebarContainer = document.createElement('div');
    sidebarContainer.id = 'ia-ses-sidebar-container';
    sidebarContainer.className = 'hidden';
    shadow.appendChild(sidebarContainer);

    // Next.js static app loader inside iframe
    const iframe = document.createElement('iframe');
    iframe.id = 'ia-ses-iframe';
    iframe.src = chrome.runtime.getURL('index.html');
    sidebarContainer.appendChild(iframe);

    // Floating trigger bubble
    const triggerBubble = document.createElement('div');
    triggerBubble.id = 'ia-ses-trigger-bubble';
    triggerBubble.innerHTML = `
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707.707M6.343 17.657l-.707.707m0-12.728l.707.707m11.314 11.314l.707.707M12 8a4 4 0 100 8 4 4 0 000-8z" />
      </svg>
    `;
    shadow.appendChild(triggerBubble);

    triggerBubble.addEventListener('click', () => {
      toggleSidebar();
    });
  }

  const toggleSidebar = () => {
    if (!sidebarContainer) return;
    
    if (isSidebarOpen) {
      sidebarContainer.className = 'hidden';
      isSidebarOpen = false;
    } else {
      sidebarContainer.className = 'visible';
      isSidebarOpen = true;
    }
  }

  // Handle cross-origin window resize messages from the React app iframe
  window.addEventListener('message', (event) => {
    if (event.data && event.data.source === 'ia-ses-sidebar') {
      if (event.data.action === 'RESIZE_SIDEBAR' && sidebarContainer) {
        if (event.data.maximized) {
          sidebarContainer.style.width = '100vw';
          sidebarContainer.style.maxWidth = '100vw';
        } else {
          sidebarContainer.style.width = '30vw';
          sidebarContainer.style.maxWidth = '600px';
        }
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'TOGGLE_SIDEBAR') {
      initSidebar();
      toggleSidebar();
      sendResponse({ success: true });
    }
    if (message.action === 'CLOSE_SIDEBAR') {
      if (sidebarContainer && isSidebarOpen) {
        toggleSidebar();
      }
      sendResponse({ success: true });
    }
  });

  // Load sidebar on startup in the top frame
  initSidebar();
}

// ==========================================
// ROLE B: TREE FRAME (ifrArvore)
// ==========================================
if (window.name === 'ifrArvore') {
  const mapSEIProcessTree = () => {
    const anchors = document.querySelectorAll('a.ancoraLink, a[target="ifrVisualizacao"]');
    const links: { title: string; url: string; isPdf: boolean }[] = [];
    
    anchors.forEach((a) => {
      const title = a.textContent?.trim().replace(/\s+/g, ' ') || 'Documento sem título';
      const url = (a as HTMLAnchorElement).href;
      
      if (url && !url.includes('javascript:')) {
        const hasPdfIcon = a.querySelector('img[src*="pdf"]') !== null || a.innerHTML.includes('pdf') || a.innerHTML.includes('PDF');
        const isPdf = hasPdfIcon || url.toLowerCase().includes('.pdf') || url.includes('acao=documento_arquivo');
        links.push({ title, url, isPdf });
      }
    });

    // Find "Consultar Andamento" link in tree menu
    let consultUrl = '';
    const allAnchors = document.querySelectorAll('a');
    for (let i = 0; i < allAnchors.length; i++) {
      const a = allAnchors[i];
      if (a.href && (a.href.includes('acao=procedimento_consultar_andamento') || a.textContent?.includes('Consultar Andamento'))) {
        consultUrl = a.href;
        break;
      }
    }

    return { links, consultUrl };
  };

  const sendTreeUpdate = () => {
    const { links, consultUrl } = mapSEIProcessTree();
    if (links.length > 0) {
      chrome.runtime.sendMessage({
        action: 'PROCESS_TREE_MAPPED',
        links,
        consultUrl
      });
    }
  };

  // Run initially after DOM settles
  setTimeout(sendTreeUpdate, 600);

  // Monitor DOM modifications in the tree list to auto-update tree mapping
  const observer = new MutationObserver(sendTreeUpdate);
  observer.observe(document.body, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'MAP_PROCESS_TREE') {
      const { links, consultUrl } = mapSEIProcessTree();
      sendResponse({ success: true, links, consultUrl });
    }
  });
}

// ==========================================
// ROLE C: DOCUMENT VIEW FRAME (ifrVisualizacao)
// ==========================================
if (window.name === 'ifrVisualizacao' || window.name === 'ifrDoc' || window.name === 'ifrDocumento') {
  
  // Scrape text content of the visualizer page locally
  const scrapeLocalPageDOM = () => {
    const bodyTextNodes: string[] = [];
    const editorArea = document.querySelector('#infraEditorOut, #infraEditorOutArea, #infraEditor, body');
    
    if (editorArea) {
      const textElements = editorArea.querySelectorAll('p, li, table td, h1, h2, h3, div');
      let currentLength = 0;
      
      for (let i = 0; i < textElements.length; i++) {
        // Skip parent structural tags that are too large
        if (textElements[i].children.length > 4) continue;
        
        const text = (textElements[i].textContent || '').trim().replace(/\s+/g, ' ');
        if (text.length > 6) {
          bodyTextNodes.push(text);
          currentLength += text.length;
          if (currentLength > 4000) break; // Limit size for chat context
        }
      }
    }

    let pageTitle = document.title || 'Documento SEI';
    // Clean document title if it contains generic SEI text
    if (pageTitle.includes('SEI -') && document.querySelector('#detalhes')) {
      const detailText = document.querySelector('#detalhes')?.textContent?.trim();
      if (detailText) pageTitle = detailText;
    }

    return {
      url: window.location.href,
      title: pageTitle,
      visibleTextSample: bodyTextNodes.join('\n').substring(0, 4000)
    };
  }

  // Action execution engine for this frame
  const executeLocalActions = async (actions: any[]) => {
    for (const action of actions) {
      const { id, type, selector, value } = action;

      chrome.runtime.sendMessage({
        action: 'ACTION_STATUS_UPDATE',
        actionId: id,
        status: 'running'
      });

      try {
        await new Promise(r => setTimeout(r, 600));

        let targetElement = document.querySelector(selector);
        if (!targetElement && type !== 'wait') {
          // Fallback search for inputs inside SEI layout
          if (selector === 'textarea' || selector === 'input') {
            targetElement = document.querySelector('textarea, input[type="text"], #infraEditor');
          }
        }

        if (type === 'wait') {
          targetElement = await new Promise<Element>((resolve, reject) => {
            const el = document.querySelector(selector);
            if (el) return resolve(el);
            
            const obs = new MutationObserver(() => {
              const element = document.querySelector(selector);
              if (element) {
                resolve(element);
                obs.disconnect();
              }
            });
            obs.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => {
              obs.disconnect();
              reject(new Error(`Timeout aguardando ${selector}`));
            }, 8000);
          });
        }

        if (!targetElement && type !== 'wait') {
          throw new Error(`Elemento não encontrado no frame de visualização.`);
        }

        switch (type) {
          case 'click':
            (targetElement as HTMLElement).click();
            break;

          case 'fill':
            const inputEl = targetElement as HTMLInputElement | HTMLTextAreaElement;
            inputEl.value = value || '';
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            inputEl.dispatchEvent(new Event('change', { bubbles: true }));
            break;

          case 'scroll':
            (targetElement as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
            break;

          case 'wait':
            break;

          default:
            throw new Error(`Ação "${type}" não suportada.`);
        }

        chrome.runtime.sendMessage({
          action: 'ACTION_STATUS_UPDATE',
          actionId: id,
          status: 'success'
        });

      } catch (error: any) {
        console.error(`[Auxiliar IA] Action error in visualizer:`, error);
        chrome.runtime.sendMessage({
          action: 'ACTION_STATUS_UPDATE',
          actionId: id,
          status: 'error',
          error: error.message || 'Falha ao executar ação.'
        });
        break;
      }
    }
  }

  // Scrape and notify background cache as soon as the document loads
  const sendScrapedUpdate = () => {
    const domContext = scrapeLocalPageDOM();
    if (domContext.visibleTextSample.length > 15) {
      chrome.runtime.sendMessage({
        action: 'AUTO_CONTEXT_SCRAPED',
        domContext
      });
    }
  };

  setTimeout(sendScrapedUpdate, 800);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'SCRAPE_DOM') {
      sendResponse({ success: true, domContext: scrapeLocalPageDOM() });
    }

    if (message.action === 'RUN_ACTIONS') {
      executeLocalActions(message.actions);
      sendResponse({ success: true });
    }

    // Support crawling inside of frame context
    if (message.action === 'CRAWL_DOCUMENT' && message.url === window.location.href) {
      sendResponse({ success: true, result: { type: 'html', data: document.body.innerText } });
    }
  });
}

// Attempt to detect logged-in user inside any frame (top bar, tree, or visualizer)
const detectLoggedUser = () => {
  const userEl = document.getElementById('txtUsuario') || 
                 document.getElementById('lnkUsuario') ||
                 document.querySelector('.infraUsuario') ||
                 document.querySelector('#txtUsuario') ||
                 document.querySelector('#lnkUsuario');
  
  if (userEl && userEl.textContent) {
    const username = userEl.textContent.trim().replace(/\s+/g, ' ');
    if (username.length > 2) {
      chrome.runtime.sendMessage({
        action: 'USER_INFO_DETECTED',
        username: username
      });
    }
  }
};

// Run user detection on startup inside all frames
setTimeout(detectLoggedUser, 1000);

// Global subpage crawler implementation helper (accessible from any frame)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'CRAWL_DOCUMENT' && message.url !== window.location.href) {
    // Perform background HTTP fetch
    fetch(message.url)
      .then(async (response) => {
        const contentType = response.headers.get('content-type') || '';
        
        if (contentType.includes('application/pdf') || message.url.includes('acao=documento_arquivo')) {
          const blob = await response.blob();
          const base64 = await blobToBase64(blob);
          sendResponse({ success: true, result: { type: 'pdf', data: base64 } });
        } else {
          // Read response as arrayBuffer to handle charset decoding (standard Latin-1/ISO-8859-1 for SEI)
          const buffer = await response.arrayBuffer();
          const contentType = response.headers.get('content-type') || '';
          let charset = 'iso-8859-1'; // Default SEI encoding
          if (contentType.includes('charset=')) {
            const match = contentType.match(/charset=([^;]+)/i);
            if (match) charset = match[1].trim();
          }
          const decoder = new TextDecoder(charset);
          const html = decoder.decode(buffer);
          
          const parser = new DOMParser();
          const doc = parser.parseFromString(html, 'text/html');
          
          // Strip code, style, and layout metadata tags to avoid parsing code noise
          doc.querySelectorAll('script, style, head, link, iframe').forEach(el => el.remove());
          
          // Target SEI tables, editor outputs, or fall back to body
          const editorOut = doc.querySelector('.infraTable, #infraEditorOut, #infraEditorOutArea, #infraEditor, body');
          let text = editorOut ? (editorOut.textContent || '') : (doc.body.textContent || '');
          
          // Clean excessive spacing
          text = text.replace(/\s+/g, ' ').trim();
          sendResponse({ success: true, result: { type: 'html', data: text.substring(0, 12000) } });
        }
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message });
      });
    return true; // Keep channel open
  }
});
