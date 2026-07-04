// Background Script - Relayer, CORS Proxy, and Tab Cache Broker

const WEBHOOK_URL = process.env.NEXT_PUBLIC_WEBHOOK_URL || 'https://agents.n8n.bizaigpt.com/webhook/ia-ses-webhook';

// Multi-tab cache storage to prevent cross-frame blocks and tab mix-ups
const tabTreeCache: Record<number, any> = {};
const tabContextCache: Record<number, any> = {};
const tabUserCache: Record<number, string> = {};

// Direct extension button click toggles the sidebar
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'TOGGLE_SIDEBAR' }, (response) => {
      if (chrome.runtime.lastError) {
        console.warn('Failed to toggle sidebar: content script not ready.');
      }
    });
  }
});

// Handle messages from Next.js UI iframe and Page Content Scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab ? sender.tab.id : null;

  // ==========================================
  // A. Messages from Content Scripts (Caching)
  // ==========================================
  
  // 1. Mapped tree links received from the tree frame (ifrArvore)
  if (message.action === 'PROCESS_TREE_MAPPED') {
    if (tabId) {
      tabTreeCache[tabId] = { links: message.links, consultUrl: message.consultUrl };
      console.log(`[Auxiliar IA] Tree mapped cache updated for tab ${tabId}: ${message.links.length} links.`);
    }
    return;
  }

  // 2. Scraped DOM context received from the visualizer frame (ifrVisualizacao)
  if (message.action === 'AUTO_CONTEXT_SCRAPED') {
    if (tabId) {
      tabContextCache[tabId] = message.domContext;
      console.log(`[Auxiliar IA] Context scraped cache updated for tab ${tabId}: ${message.domContext.title}`);
    }
    // Broadcast back to Next.js UI iframe
    chrome.runtime.sendMessage(message);
    return;
  }

  // 3. Status updates from automated actions (forward to Next.js UI)
  if (message.action === 'ACTION_STATUS_UPDATE') {
    chrome.runtime.sendMessage(message);
    return;
  }

  // 3.5. Active user metadata detected inside SEI frames
  if (message.action === 'USER_INFO_DETECTED') {
    if (tabId && message.username) {
      tabUserCache[tabId] = message.username;
      console.log(`[Auxiliar IA] Active user cached for tab ${tabId}: ${message.username}`);
      chrome.runtime.sendMessage(message);
    }
    return;
  }

  // ==========================================
  // B. Messages from Next.js UI (Retrieval)
  // ==========================================

  // 4. Next.js requested page DOM information (returns cached frame context)
  if (message.action === 'GET_PAGE_CONTEXT') {
    if (tabId && tabContextCache[tabId]) {
      const cached = tabContextCache[tabId];
      sendResponse({
        success: true,
        url: cached.url || '',
        title: cached.title || '',
        domContext: cached,
        username: tabUserCache[tabId] || null
      });
    } else {
      // Fallback: try to ask the active frame directly
      if (tabId) {
        chrome.tabs.sendMessage(tabId, { action: 'SCRAPE_DOM' }, (response) => {
          const lastError = chrome.runtime.lastError;
          if (!lastError && response && response.success) {
            tabContextCache[tabId] = response.domContext;
            sendResponse({
              success: true,
              url: response.domContext.url || '',
              title: response.domContext.title || '',
              domContext: response.domContext,
              username: tabUserCache[tabId] || null
            });
          } else {
            sendResponse({ success: false, error: 'Contexto de página ainda não carregado.' });
          }
        });
        return true; // Keep channel open
      } else {
        sendResponse({ success: false, error: 'Aba remetente não identificada.' });
      }
    }
    return;
  }

  // 5. Next.js requested to map/get the process tree (returns cached tree links)
  if (message.action === 'MAP_PROCESS_TREE') {
    if (tabId && tabTreeCache[tabId]) {
      sendResponse({ success: true, ...tabTreeCache[tabId] });
    } else {
      // Fallback: try to ask the tree frame directly
      if (tabId) {
        chrome.tabs.sendMessage(tabId, { action: 'MAP_PROCESS_TREE' }, (response) => {
          const lastError = chrome.runtime.lastError;
          if (!lastError && response && response.success) {
            tabTreeCache[tabId] = { links: response.links, consultUrl: response.consultUrl };
            sendResponse({ success: true, links: response.links, consultUrl: response.consultUrl });
          } else {
            sendResponse({ success: false, error: 'Árvore de documentos não localizada no cache.' });
          }
        });
        return true; // Keep channel open
      } else {
        sendResponse({ success: false, error: 'Aba remetente não identificada.' });
      }
    }
    return;
  }

  // 6. Next.js requested execution of DOM actions on the page
  if (message.action === 'EXECUTE_DOM_ACTIONS') {
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { 
        action: 'RUN_ACTIONS', 
        actions: message.actions 
      });
    }
    return;
  }

  // 7. Next.js requested background crawl content for a subpage URL
  if (message.action === 'CRAWL_DOCUMENT') {
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { action: 'CRAWL_DOCUMENT', url: message.url }, (response) => {
        sendResponse(response);
      });
      return true; // Keep channel open for async response
    } else {
      sendResponse({ success: false, error: 'Aba remetente não identificada.' });
    }
    return;
  }

  // 8. Next.js requested to send data to the AI webhook (Proxy to bypass CORS/CSP)
  if (message.action === 'POST_WEBHOOK') {
    const payload = { ...message.payload };
    
    // Inject logged-in user name as the canonical sessionId parameter
    if (tabId && tabUserCache[tabId]) {
      payload.sessionId = tabUserCache[tabId];
    } else {
      payload.sessionId = 'usuario_sei_anonimo';
    }

    fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })
    .then(async (res) => {
      const text = await res.text();
      
      if (!res.ok) {
        throw new Error(`Servidor retornou status ${res.status}: ${text || 'Sem resposta'}`);
      }
      
      if (!text || text.trim() === '') {
        throw new Error('O servidor retornou uma resposta vazia. Verifique se o fluxo está ativo.');
      }
      
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error(`Resposta do servidor inválida (Não é JSON): ${text.substring(0, 150)}`);
      }
    })
    .then((data) => {
      sendResponse({ success: true, data });
    })
    .catch((err) => {
      console.error('Webhook request failed:', err);
      sendResponse({ success: false, error: err.message });
    });
    return true; // Keep channel open
  }

  // 9. UI requested to close the sidebar
  if (message.action === 'CLOSE_SIDEBAR') {
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { action: 'CLOSE_SIDEBAR' });
    }
    return;
  }
});
