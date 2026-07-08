'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Plus,
  Mic,
  ChevronDown,
  Send,
  Layers,
  Globe,
  Play,
  CheckCircle,
  AlertCircle,
  X,
  RefreshCw,
  Terminal,
  FileText,
  UploadCloud,
  FileUp,
  FolderOpen,
  Check,
  Copy,
  Minimize2,
  Maximize2
} from 'lucide-react';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: Date;
}

interface PageAction {
  id: string;
  type: 'click' | 'fill' | 'scrape' | 'wait' | 'scroll';
  selector: string;
  value?: string;
  status: 'pending' | 'running' | 'success' | 'error';
  error?: string;
}

interface ContextBlock {
  id: string;
  title: string;
  type: 'html' | 'pdf' | 'anexo';
  preview: string;
  fullText: string;
  fileBase64?: string;
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [model, setModel] = useState<'Flash' | 'Pro'>('Flash');
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [isConnecting, setIsConnecting] = useState(true);
  const [loggedUser, setLoggedUser] = useState<string | null>(null);

  // Active Tab Info
  const [activeTabInfo, setActiveTabInfo] = useState<{ url: string; title: string }>({
    url: 'https://sei.go.gov.br',
    title: 'SEI - Processo'
  });

  // Context Blocks (Modern Cards on Top)
  const [contextBlocks, setContextBlocks] = useState<ContextBlock[]>([]);
  const [treeLinks, setTreeLinks] = useState<{ title: string; url: string; isPdf: boolean }[]>([]);
  const [expandedBlock, setExpandedBlock] = useState<ContextBlock | null>(null);
  const [isModalMaximized, setIsModalMaximized] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);

  // Tree Crawler State
  const [isCrawling, setIsCrawling] = useState(false);
  const [crawlProgress, setCrawlProgress] = useState(0);
  const [crawlTotal, setCrawlTotal] = useState(0);
  const [crawlerStatusText, setCrawlerStatusText] = useState('');

  // Dropzone State
  const [dragActive, setDragActive] = useState(false);

  // Automation Action Tracking
  const [runningActions, setRunningActions] = useState<PageAction[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Scroll to bottom of messages
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, runningActions]);

  // Adjust textarea height dynamically
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [inputText]);

  // Prevent default drag/drop behaviors globally inside iframe to avoid raw file page navs
  useEffect(() => {
    const preventDrag = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('dragenter', preventDrag);
    window.addEventListener('dragover', preventDrag);
    window.addEventListener('drop', preventDrag);
    return () => {
      window.removeEventListener('dragenter', preventDrag);
      window.removeEventListener('dragover', preventDrag);
      window.removeEventListener('drop', preventDrag);
    };
  }, []);

  // Extract process number helper (SEI specific)
  const extractProcessId = (url: string, title: string): string => {
    const processRegex = /\b202\d{11,17}\b/;
    const matchUrl = url.match(processRegex);
    if (matchUrl) return matchUrl[0];
    const matchTitle = title.match(processRegex);
    if (matchTitle) return matchTitle[0];
    return url;
  };

  // Initialize Extension Context, load storage, and scrape active document
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      setIsConnecting(false);

      // 1. Fetch current tab context
      chrome.runtime.sendMessage({ action: 'GET_PAGE_CONTEXT' }, (response) => {
        if (response && response.success) {
          const tabUrl = response.url;
          const tabTitle = response.title;
          setActiveTabInfo({ url: tabUrl, title: tabTitle });

          const processId = extractProcessId(tabUrl, tabTitle);
          // 2. Load storage for this process
          if (chrome.storage && chrome.storage.local) {
            chrome.storage.local.get(['currentProcessId', 'contextBlocks', 'messages', 'treeLinks', 'loggedUser'], (result) => {
              let initialBlocks: ContextBlock[] = [];
              let initialMessages: Message[] = [];

              if (result.currentProcessId === processId) {
                // Same process, restore previous session
                initialBlocks = result.contextBlocks || [];
                initialMessages = (result.messages || []).map((m: any) => ({
                  ...m,
                  timestamp: new Date(m.timestamp)
                }));
                if (result.treeLinks) {
                  setTreeLinks(result.treeLinks);
                }
                if (result.loggedUser) {
                  setLoggedUser(result.loggedUser);
                }
              }

              // Update or append the active page block with fresh content
              if (response.domContext && response.domContext.url && !response.domContext.url.startsWith('about:')) {
                const blockId = response.domContext.url;
                const activePageBlock: ContextBlock = {
                  id: blockId,
                  title: response.domContext.title || 'Documento Ativo',
                  type: 'html',
                  preview: response.domContext.visibleTextSample
                    ? response.domContext.visibleTextSample.substring(0, 120) + '...'
                    : 'Página vazia.',
                  fullText: response.domContext.visibleTextSample || ''
                };

                const exists = initialBlocks.some(b => b.id === blockId);
                if (exists) {
                  initialBlocks = initialBlocks.map(b => b.id === blockId ? activePageBlock : b);
                } else {
                  initialBlocks = [activePageBlock, ...initialBlocks];
                }
              }

              setContextBlocks(initialBlocks);
              setMessages(initialMessages);

              if (response.username) {
                setLoggedUser(response.username);
              }

              // Save active process key
              chrome.storage.local.set({ currentProcessId: processId });
            });
          }
        }
      });

      // 3. Listen for messages (AUTO_CONTEXT_SCRAPED or status updates)
      const messageListener = (message: any) => {
        if (message.action === 'USER_INFO_DETECTED' && message.username) {
          setLoggedUser(message.username);
        }

        if (message.action === 'AUTO_CONTEXT_SCRAPED' && message.domContext) {
          const context = message.domContext;

          // Guard: ignore invalid helper pages, blank frames, or about:blank
          if (!context.url || context.url.startsWith('about:') || context.url === 'blank') {
            return;
          }

          // Use the URL as the block ID to prevent multiple duplicates
          const blockId = context.url;

          addContextBlock({
            id: blockId,
            title: context.title || 'Documento Lido',
            type: 'html',
            preview: context.visibleTextSample
              ? context.visibleTextSample.substring(0, 120) + '...'
              : 'Página vazia.',
            fullText: context.visibleTextSample || ''
          });
        }

        if (message.action === 'ACTION_STATUS_UPDATE') {
          setRunningActions(prev =>
            prev.map(act => act.id === message.actionId ? { ...act, status: message.status, error: message.error } : act)
          );
        }
      };

      chrome.runtime.onMessage.addListener(messageListener);
      return () => chrome.runtime.onMessage.removeListener(messageListener);
    } else {
      // Mock Context for Local Browser Preview
      setTimeout(() => {
        setIsConnecting(false);
        setActiveTabInfo({ url: 'https://sei.go.gov.br/controlador.php?processo=123', title: 'SEI - Processo 202600010067410' });
        addContextBlock({
          id: 'mock-active-page',
          title: 'Despacho 19 (9256556)',
          type: 'html',
          preview: 'Processo aberto na unidade: SES/ASTRA-21273 (atribuído para 1129073112). SES/CRISV-23591 (atribuído para arapo).',
          fullText: 'Processo aberto na unidade: SES/ASTRA-21273 (atribuído para 1129073112). SES/CRISV-23591 (atribuído para arapo). SES/DMR-CN-03608. Solicito parecer técnico a respeito da RAG 2022.'
        });
      }, 600);
    }
  }, []);

  // Helper to extract id_documento from a URL
  const getDocIdFromUrl = (url: string) => {
    const docIdMatch = url.match(/[?&]id_documento=(\d+)/);
    return docIdMatch ? docIdMatch[1] : null;
  };

  // Automatically save state to chrome.storage.local when context or messages change
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && activeTabInfo.url) {
      const processId = extractProcessId(activeTabInfo.url, activeTabInfo.title);
      chrome.storage.local.set({
        currentProcessId: processId,
        contextBlocks,
        messages,
        treeLinks
      });
    }
  }, [contextBlocks, messages, treeLinks, activeTabInfo.url, activeTabInfo.title]);

  // Resolves a clean document title by matching the id_documento in SEI URLs
  const getCleanDocumentTitle = (url: string, defaultTitle: string, linksList: typeof treeLinks) => {
    if (url === 'consultar-andamento') return 'Histórico de Andamentos (Consulta Andamento)';

    const docId = getDocIdFromUrl(url);

    if (docId) {
      const matched = linksList.find(link => {
        const linkDocId = getDocIdFromUrl(link.url);
        return linkDocId && linkDocId === docId;
      });

      if (matched) {
        let suffix = '';
        if (url.includes('acao=documento_assinaturas')) {
          suffix = ' - Assinaturas';
        }
        return `${matched.title}${suffix}`;
      }
    }

    // Fallback: match by URL directly
    const matchedByUrl = linksList.find(link => link.url === url);
    if (matchedByUrl) return matchedByUrl.title;

    return defaultTitle;
  };

  // Retroactively update context card titles once treeLinks are loaded/mapped
  useEffect(() => {
    if (treeLinks.length > 0) {
      setContextBlocks(prev =>
        prev.map(block => {
          const resolvedTitle = getCleanDocumentTitle(block.id, block.title, treeLinks);
          if (block.title !== resolvedTitle) {
            return { ...block, title: resolvedTitle };
          }
          return block;
        })
      );
    }
  }, [treeLinks]);

  // Helper to add context blocks (ensuring overrides instead of duplicates)
  const addContextBlock = (block: ContextBlock) => {
    setContextBlocks(prev => {
      const docId = getDocIdFromUrl(block.id);
      const finalTitle = getCleanDocumentTitle(block.id, block.title, treeLinks);

      // Use the canonical id_documento as the block's identifier if available
      const blockId = docId || block.id;
      const newBlock = { ...block, id: blockId, title: finalTitle };

      const exists = prev.some(b => b.id === newBlock.id);
      if (exists) {
        return prev.map(b => {
          if (b.id === newBlock.id) {
            // Overwrite and keep whichever has richer/longer text content
            const keepNew = newBlock.fullText.length >= b.fullText.length;
            return {
              ...newBlock,
              fullText: keepNew ? newBlock.fullText : b.fullText,
              preview: keepNew ? newBlock.preview : b.preview,
              fileBase64: newBlock.fileBase64 || b.fileBase64
            };
          }
          return b;
        });
      }
      return [...prev, newBlock];
    });
  };

  const handleRemoveBlock = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setContextBlocks(prev => prev.filter(b => b.id !== id));
  };

  // Start Crawling SEI tree
  const handleMapProcessTree = () => {
    if (isCrawling) return;

    if (typeof chrome !== 'undefined' && chrome.runtime) {
      setIsCrawling(true);
      setCrawlerStatusText('Escaneando árvore lateral de documentos...');

      chrome.runtime.sendMessage({ action: 'MAP_PROCESS_TREE' }, async (response) => {
        if (response && response.success && response.links && response.links.length > 0) {
          const links = response.links;
          const consultUrl = response.consultUrl;

          setTreeLinks(links); // Cache the tree links in React state

          const hasConsult = !!consultUrl;
          setCrawlTotal(links.length + (hasConsult ? 1 : 0));
          setCrawlProgress(0);

          // 1. Fetch "Consultar Andamento" history page first if available
          if (hasConsult) {
            setCrawlerStatusText('Lendo histórico de andamentos...');
            try {
              const crawlRes = await new Promise<any>((resolve) => {
                chrome.runtime.sendMessage({ action: 'CRAWL_DOCUMENT', url: consultUrl }, (res) => {
                  resolve(res);
                });
              });

              if (crawlRes && crawlRes.success && crawlRes.result) {
                addContextBlock({
                  id: 'consultar-andamento',
                  title: 'Histórico de Andamentos (Consulta Andamento)',
                  type: 'html',
                  preview: 'Histórico de tramitação do processo no SEI.',
                  fullText: crawlRes.result.data
                });
              }
            } catch (err) {
              console.error('Failed to crawl Consultar Andamento:', err);
            }
            setCrawlProgress(prev => prev + 1);
            await new Promise(r => setTimeout(r, 400));
          }

          // 2. Process tree links sequentially
          for (let i = 0; i < links.length; i++) {
            const link = links[i];
            setCrawlerStatusText(`Lendo: ${link.title}...`);

            try {
              const crawlRes = await new Promise<any>((resolve) => {
                chrome.runtime.sendMessage({ action: 'CRAWL_DOCUMENT', url: link.url }, (res) => {
                  resolve(res);
                });
              });

              if (crawlRes && crawlRes.success && crawlRes.result) {
                const doc = crawlRes.result;
                addContextBlock({
                  id: link.url,
                  title: link.title,
                  type: doc.type === 'pdf' ? 'pdf' : 'html',
                  preview: doc.type === 'pdf' ? 'Arquivo PDF anexado' : doc.data.substring(0, 100) + '...',
                  fullText: doc.type === 'pdf' ? `[PDF File: ${link.title}]` : doc.data,
                  fileBase64: doc.type === 'pdf' ? doc.data : undefined
                });
              }
            } catch (err) {
              console.error('Failed to crawl link:', link.title, err);
            }

            setCrawlProgress(prev => prev + 1);
            // Delay slightly for visual pacing and network safety
            await new Promise(r => setTimeout(r, 400));
          }

          setCrawlerStatusText('Mapeamento finalizado!');
          setTimeout(() => setIsCrawling(false), 2000);
        } else {
          setIsCrawling(false);
          setMessages(prev => [...prev, {
            id: `err-${Date.now()}`,
            role: 'system',
            text: 'Não foi possível identificar links de documentos na barra lateral. Certifique-se de estar no SEI com a árvore de documentos ativa.',
            timestamp: new Date()
          }]);
        }
      });
    } else {
      // Mock Crawler Simulation for Dev Preview
      setIsCrawling(true);
      setCrawlerStatusText('Escaneando árvore lateral do SEI (Simulado)...');

      const mockLinks = [
        { title: 'Relatório Resposta Diligências', url: 'mock-1', isPdf: false },
        { title: 'ANEXO RAG 2022 (PDF)', url: 'mock-2', isPdf: true },
        { title: 'Despacho 40 (9251838)', url: 'mock-3', isPdf: false },
        { title: 'ANEXO 1ª RDQA 2026 (PDF)', url: 'mock-4', isPdf: true }
      ];

      setCrawlTotal(mockLinks.length);
      setCrawlProgress(0);

      let idx = 0;
      const crawlInterval = setInterval(() => {
        if (idx >= mockLinks.length) {
          clearInterval(crawlInterval);
          setCrawlerStatusText('Mapeamento finalizado!');
          setTimeout(() => setIsCrawling(false), 1500);
          return;
        }

        const link = mockLinks[idx];
        setCrawlerStatusText(`Lendo: ${link.title}...`);

        addContextBlock({
          id: link.url,
          title: link.title,
          type: link.isPdf ? 'pdf' : 'html',
          preview: link.isPdf ? 'Documento PDF importado.' : `Simulação do conteúdo do despacho ${link.title}...`,
          fullText: link.isPdf ? `[PDF File: ${link.title}]` : `Contém dados técnicos sobre as despesas da SES no ano fiscal. Aprovado pela gerência técnica.`,
          fileBase64: link.isPdf ? 'JVBERi0xLjQKJ...' : undefined
        });

        idx++;
        setCrawlProgress(idx);
      }, 900);
    }
  };

  // Drag and Drop PDF Handling
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleFiles(e.target.files);
    }
  };

  const handleFiles = (files: FileList) => {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

      if (!isPdf) {
        setMessages(prev => [...prev, {
          id: `err-${Date.now()}-${i}`,
          role: 'system',
          text: `Erro: O arquivo "${file.name}" não é um PDF válido. Apenas PDFs são aceitos.`,
          timestamp: new Date()
        }]);
        continue;
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const base64data = e.target?.result as string;
        const base64 = base64data.split(',')[1];

        addContextBlock({
          id: `uploaded-${Date.now()}-${i}`,
          title: file.name,
          type: 'anexo',
          preview: `PDF anexado manualmente (${(file.size / 1024).toFixed(1)} KB)`,
          fullText: `[Arquivo PDF Anexado: ${file.name}]`,
          fileBase64: base64
        });
      };
      reader.readAsDataURL(file);
    }
  };

  // Webhook submission (Processes text contexts + base64 PDFs)
  const executeWebhookQuery = async (queryText: string, isResolutionProposal = false) => {
    if (isProcessing) return;
    setIsProcessing(true);

    // Keep the visible chat bubble clean, while sending the full detailed instructions in the payload
    const displayQuery = isResolutionProposal
      ? "Sugerir minuta de despacho oficial para resolução do processo."
      : queryText;

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      text: displayQuery,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMsg]);

    // Format all context blocks to send inside payload (flagging the document currently active on screen)
    // Token budget: truncate each block and cap total to avoid exceeding model context limits
    const MAX_BLOCK_CHARS = 15000;   // ~3,750 tokens per block
    const MAX_TOTAL_CHARS = 800000;  // ~200k tokens total budget for context
    const activeDocId = activeTabInfo.url ? getDocIdFromUrl(activeTabInfo.url) : null;
    let totalChars = 0;
    const formattedBlocks: Array<{ title: string; type: string; content: string; fileBase64?: string; isActiveViewedDocument: boolean }> = [];
    for (const b of contextBlocks) {
      const blockDocId = getDocIdFromUrl(b.id) || b.id;
      const isActiveViewed = (activeDocId && blockDocId === activeDocId) || b.id === activeTabInfo.url || b.id === 'active-page';
      // Skip PDFs from text budget (they are handled separately by the backend)
      let truncatedContent = b.fullText || '';
      if (!b.fileBase64) {
        if (truncatedContent.length > MAX_BLOCK_CHARS) {
          truncatedContent = truncatedContent.substring(0, MAX_BLOCK_CHARS) + '\n\n[... conteúdo truncado por limite de tokens ...]';
        }
        if (totalChars + truncatedContent.length > MAX_TOTAL_CHARS) {
          const remaining = MAX_TOTAL_CHARS - totalChars;
          if (remaining > 500) {
            truncatedContent = truncatedContent.substring(0, remaining) + '\n\n[... conteúdo truncado por limite total de tokens ...]';
          } else {
            // Skip this block entirely
            continue;
          }
        }
        totalChars += truncatedContent.length;
      }
      formattedBlocks.push({
        title: b.title,
        type: b.type,
        content: truncatedContent,
        fileBase64: b.fileBase64,
        isActiveViewedDocument: isActiveViewed
      });
    }

    const payload = {
      url: activeTabInfo.url,
      title: activeTabInfo.title,
      model: model,
      userMessage: queryText,
      isResolutionProposal: isResolutionProposal,
      contextBlocks: formattedBlocks,
      history: messages.map(m => ({ role: m.role, content: m.text }))
    };

    try {
      if (typeof chrome !== 'undefined' && chrome.runtime) {
        chrome.runtime.sendMessage({
          action: 'POST_WEBHOOK',
          payload: payload
        }, (response) => {
          setIsProcessing(false);
          if (response && response.success) {
            handleWebhookResponse(response.data);
          } else {
            const errorMsg = response?.error || 'Erro ao comunicar com o servidor.';
            setMessages(prev => [...prev, {
              id: (Date.now() + 1).toString(),
              role: 'system',
              text: `Erro: ${errorMsg}`,
              timestamp: new Date()
            }]);
          }
        });
      } else {
        // Simulating webhook response in Dev mode
        setTimeout(() => {
          setIsProcessing(false);
          const responseText = isResolutionProposal
            ? `### Proposta de Resolução (Minuta de Despacho)\n\nCom base nas informações do processo da Secretaria de Estado da Saúde (SES):\n\n**DESPACHO Nº 243/2026 - ASTRA**\n\n1. **Do Relatório**: Identificamos que o processo trata do relatório RAG 2022 e do Despacho 19, solicitando parecer técnico.\n2. **Da Decisão**: Diante da análise técnica dos custos fiscais apresentados nos PDFs, declaro **DEFERIDA** a dotação orçamentária suplementar de custeio.\n3. **Do Encaminhamento**: Encaminhe-se à gerência financeira da SES para assinatura e liberação.\n\n*Minuta gerada automaticamente com base em ${contextBlocks.length} documentos recolhidos.*`
            : `Recebi sua solicitação sobre os documentos anexados. O conteúdo do seu processo possui informações fiscais e despachos pendentes. Posso redigir respostas ou realizar preenchimentos automáticos nos formulários detectados.`;

          handleWebhookResponse({
            response: responseText,
            actions: isResolutionProposal ? [
              { id: 'act-1', type: 'scroll', selector: 'textarea' },
              { id: 'act-2', type: 'fill', selector: 'textarea', value: 'Minuta Aprovada. Conforme Despacho Orçamentário da SES...' }
            ] : []
          });
        }, 2000);
      }
    } catch (err) {
      setIsProcessing(false);
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'system',
        text: `Erro: ${(err as Error).message}`,
        timestamp: new Date()
      }]);
    }
  };

  const simulateActionExecution = (actions: PageAction[]) => {
    let index = 0;
    const runNext = () => {
      if (index >= actions.length) return;
      const current = actions[index];

      // Mark running
      setRunningActions(prev =>
        prev.map(act => act.id === current.id ? { ...act, status: 'running' } : act)
      );

      setTimeout(() => {
        // Mark success
        setRunningActions(prev =>
          prev.map(act => act.id === current.id ? { ...act, status: 'success' } : act)
        );
        index++;
        setTimeout(runNext, 800);
      }, 1200);
    };
    setTimeout(runNext, 500);
  };

  const handleWebhookResponse = (data: any) => {
    // 1. Add AI Text response
    if (data.response) {
      setMessages(prev => [...prev, {
        id: Date.now().toString(),
        role: 'assistant',
        text: data.response,
        timestamp: new Date()
      }]);
    }

    // 2. Add Actions to track and notify content script to run them
    if (data.actions && Array.isArray(data.actions)) {
      const parsedActions: PageAction[] = data.actions.map((act: any, idx: number) => ({
        id: act.id || `${Date.now()}-${idx}`,
        type: act.type,
        selector: act.selector,
        value: act.value,
        status: 'pending'
      }));

      setRunningActions(prev => [...prev, ...parsedActions]);

      // Trigger action script in chrome extension content context
      if (typeof chrome !== 'undefined' && chrome.runtime) {
        chrome.runtime.sendMessage({
          action: 'EXECUTE_DOM_ACTIONS',
          actions: parsedActions
        });
      } else {
        // Dev mode simulation of actions
        simulateActionExecution(parsedActions);
      }
    }
  };

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 2000);
  };

  const handleToggleMaximize = (nextState: boolean) => {
    setIsModalMaximized(nextState);
    if (typeof window !== 'undefined') {
      window.parent.postMessage({
        source: 'ia-ses-sidebar',
        action: 'RESIZE_SIDEBAR',
        maximized: nextState
      }, '*');
    }
  };

  const renderMarkdown = (text: string) => {
    if (!text) return null;
    const lines = text.split('\n');
    return lines.map((line, idx) => {
      const isListItem = line.trim().startsWith('- ') || line.trim().startsWith('* ');
      const isHeader = line.trim().startsWith('#');

      let cleanText = line;
      let headerLevel = 0;

      if (isHeader) {
        headerLevel = line.match(/^#+/)?.[0].length || 1;
        cleanText = line.replace(/^#+\s*/, '');
      } else if (isListItem) {
        cleanText = line.replace(/^[-*]\s*/, '');
      }

      // Match bold **text** in cleanText
      const boldRegex = /\*\*(.*?)\*\*/g;
      let parts = [];
      let lastIndex = 0;
      let match;

      while ((match = boldRegex.exec(cleanText)) !== null) {
        if (match.index > lastIndex) {
          parts.push(cleanText.substring(lastIndex, match.index));
        }
        parts.push(<strong key={match.index}>{match[1]}</strong>);
        lastIndex = boldRegex.lastIndex;
      }
      if (lastIndex < cleanText.length) {
        parts.push(cleanText.substring(lastIndex));
      }

      const content = parts.length > 0 ? parts : cleanText;

      if (isHeader) {
        const Tag = `h${Math.min(headerLevel + 1, 6)}` as keyof JSX.IntrinsicElements;
        return <Tag key={idx} className="md-header">{content}</Tag>;
      }

      if (isListItem) {
        return <li key={idx} className="md-li">{content}</li>;
      }

      // If the line is empty, render a small spacing break
      if (!line.trim()) {
        return <div key={idx} style={{ height: '8px' }} />;
      }

      return <p key={idx} className="md-p">{content}</p>;
    });
  };

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim() || isProcessing) return;

    const query = inputText;
    setInputText('');
    executeWebhookQuery(query);
  };

  // Triggers the special resolution proposal flow
  const handleSuggestResolution = () => {
    if (contextBlocks.length === 0 || isProcessing) return;
    executeWebhookQuery(
      `Com base em todo o histórico e documentos anexados no contexto deste processo do SEI, analise as demandas e faça as seguintes entregas de forma estritamente separada:

1. HISTÓRICO DE ANDAMENTO (Apenas para Leitura do Usuário):
Apresente um resumo cronológico e objetivo dos despachos anteriores, citando os setores de origem e os números dos documentos (SEI) para contextualização do usuário.

2. MINUTA DE DESPACHO DE RESPOSTA (Texto do Documento Oficial):
Crie a minuta oficial de despacho de resposta de forma isolada, pronta para copiar e colar no SEI.
- A minuta deve começar DIRETAMENTE com o cabeçalho oficial (ex: "Referência: Processo nº...", "Assunto...", "DESPACHO Nº...") seguido diretamente do parágrafo de resposta (ex: "Em atenção ao Despacho nº [X], que solicita...").
- CRÍTICO: NÃO insira o resumo dos andamentos de outras áreas (como a situação das diligências por macrorregião descritas no item I) dentro da minuta do despacho oficial. A minuta da SUREG deve responder especificamente ao despacho que demandou a superintendência (ex: Despacho nº 153 da ASSTRA), informando diretamente sobre os instrumentos normativos de regulação vigentes (item II), os documentos em fase de atualização (item III) e o encaminhamento final (item IV). O histórico das macrorregiões NÃO deve fazer parte da minuta oficial de resposta!

DIRETRIZES DE SEGURANÇA E PREVENÇÃO DE ALUCINAÇÕES:
- O agente não deve sob nenhuma hipótese inventar protocolos, CNES, legislações, prazos ou informações técnicas que não estejam explícitas nos documentos anexados no contexto.
- Se alguma informação estiver faltando (como respostas pendentes de municípios ou áreas), relate explicitamente como "pendente" ou "não localizado nos documentos do processo".`,
      true
    );
  };

  const handleQuickAction = (type: string) => {
    if (isProcessing) return;
    let text = '';
    if (type === 'analyze') {
      text = 'Faça um resumo executivo dos pontos principais baseando-se nos blocos de contexto que coletamos até agora.';
    } else if (type === 'actions') {
      text = 'O que está faltando para resolvermos este processo de acordo com os documentos lidos?';
    }
    executeWebhookQuery(text);
  };

  const handleClosePanel = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.sendMessage({ action: 'CLOSE_SIDEBAR' });
    } else {
      alert('Ação de fechar extensão');
    }
  };

  return (
    <main className="app-container">
      {/* HEADER BAR */}
      <header className="extension-header glass">
        <div className="logo-section">
          <div className="glow-dot"></div>
          <Sparkles size={18} className="sparkle-icon" />
          <span className="title-text">Auxiliar de IA <span className="logo-accent">SES</span></span>
        </div>

        <div className="header-actions">
          <div className="status-badge" title={activeTabInfo.url}>
            <Globe size={12} />
            <span className="truncate">{new URL(activeTabInfo.url).hostname}</span>
          </div>
          <button className="close-btn" onClick={handleClosePanel} aria-label="Fechar painel">
            <X size={16} />
          </button>
        </div>
      </header>

      {/* CORE DISPLAY CONTAINER */}
      <div className="main-content">

        {/* CONTEXT SECTION: MODERN CARDS GRID & FILE DROP DRAWER */}
        <section className="context-section-wrapper animate-fade-in">
          {contextBlocks.length > 0 && (
            <>
              <div className="context-header-row animate-fade-in" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', padding: '0 4px' }}>
                <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Documentos no Contexto</span>
                <span className="context-counter-badge" style={{ background: 'linear-gradient(135deg, #4f46e5, #8b5cf6)', color: '#fff', fontSize: '9px', fontWeight: 700, padding: '2px 8px', borderRadius: '12px', boxShadow: '0 0 8px rgba(139, 92, 246, 0.4)' }}>
                  {contextBlocks.length} {contextBlocks.length === 1 ? 'bloco' : 'blocos'}
                </span>
              </div>
              <div className="context-grid">
                {contextBlocks.map((block) => (
                  <div
                    key={block.id}
                    className="context-card glass"
                    onClick={() => setExpandedBlock(block)}
                  >
                    <div className="context-card-header">
                      <span className="context-card-title">{block.title}</span>
                      <button
                        className="context-card-remove"
                        onClick={(e) => handleRemoveBlock(block.id, e)}
                        title="Remover contexto"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <p className="context-card-body">{block.preview}</p>
                    <div className="context-card-footer">
                      <span className={`badge-type ${block.type}`}>
                        {block.type === 'anexo' ? 'anexo' : block.type}
                      </span>
                      <div className="status-lido">
                        <div className="status-glow-dot"></div>
                        <span>Lido</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* CRAWLER CONTROLLER (Shown when crawling, or when SEI tree is scanned) */}
          {isCrawling && (
            <div className="crawler-container glass animate-fade-in">
              <div className="crawler-header-row">
                <span className="crawler-title">Indexando Documentos</span>
                <span className="crawler-progress-text">{crawlProgress} / {crawlTotal}</span>
              </div>
              <div className="crawler-progress-bar">
                <div
                  className="crawler-progress-fill"
                  style={{ width: `${crawlTotal > 0 ? (crawlProgress / crawlTotal) * 100 : 0}%` }}
                ></div>
              </div>
              <span className="crawler-status-label">{crawlerStatusText}</span>
            </div>
          )}

          {/* DRAG-AND-DROP PDF DROPZONE */}
          <div
            className={`dropzone-container ${dragActive ? 'drag-active' : ''}`}
            onDragEnter={handleDrag}
            onDragOver={handleDrag}
            onDragLeave={handleDrag}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
            <FileUp size={20} className="accent-color" />
            <div>
              <span className="dropzone-title">Anexar PDFs adicionais</span>
              <p className="dropzone-subtitle">Arraste arquivos ou clique para selecionar</p>
            </div>
          </div>

          {/* QUICK TOOLBOX ACTIONS (Permanently visible under PDF Dropzone) */}
          <div className="quick-actions-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '12px' }}>
            <button
              type="button"
              className="quick-action-btn"
              style={{ justifyContent: 'center', padding: '10px', borderRadius: '10px' }}
              onClick={handleMapProcessTree}
              disabled={isCrawling}
            >
              <FolderOpen size={13} className="accent-color" />
              <span style={{ fontWeight: 500 }}>Mapear Processo</span>
            </button>
            <button
              type="button"
              className="quick-action-btn"
              style={{ justifyContent: 'center', padding: '10px', borderRadius: '10px' }}
              onClick={() => handleQuickAction('analyze')}
              disabled={isProcessing}
            >
              <Terminal size={13} className="accent-color" />
              <span style={{ fontWeight: 500 }}>Resumir Contexto</span>
            </button>
          </div>
        </section>

        {/* If no messages, show the welcome greeting */}
        {messages.length === 0 ? (
          <div className="assistant-welcome-container animate-fade-in">
            <div className="hero-radial-glow"></div>
            <div className="welcome-inner">
              <h1 className="welcome-title">{loggedUser ? `Olá, ${loggedUser.split(' ')[0]}!` : 'Como posso ajudar?'}</h1>
              <p className="welcome-subtitle">O assistente está carregado e pronto para analisar as informações.</p>

              {/* Quick actions are now permanently visible under the PDF Dropzone above */}
            </div>
          </div>
        ) : (
          /* CHAT CONVERSATION VIEW */
          <div className="chat-container">
            {messages.map((msg) => (
              <div key={msg.id} className={`message-row ${msg.role}`}>
                <div className="avatar">
                  {msg.role === 'user' ? 'L' : msg.role === 'system' ? 'S' : <Sparkles size={14} />}
                </div>
                <div className="message-bubble">
                  <div className="message-text">{renderMarkdown(msg.text)}</div>

                  {msg.role === 'assistant' && msg.text.length > 200 && (
                    <div style={{ marginTop: '10px', display: 'flex', gap: '8px' }}>
                      <button
                        type="button"
                        className="modal-action-btn"
                        style={{ background: 'rgba(79, 70, 229, 0.15)', borderColor: 'rgba(79, 70, 229, 0.3)', padding: '4px 8px', borderRadius: '4px' }}
                        onClick={() => {
                          setExpandedBlock({
                            id: msg.id,
                            title: 'Minuta Gerada pelo Agente',
                            type: 'html',
                            preview: '',
                            fullText: msg.text
                          });
                          handleToggleMaximize(true); // Open maximized immediately!
                        }}
                      >
                        <Maximize2 size={12} />
                        <span>Leitura em Tela Cheia</span>
                      </button>
                      <button
                        type="button"
                        className="modal-action-btn"
                        style={{ padding: '4px 8px', borderRadius: '4px' }}
                        onClick={() => handleCopyText(msg.text)}
                      >
                        <Copy size={12} />
                        <span>Copiar Minuta</span>
                      </button>
                    </div>
                  )}

                  <span className="message-time">
                    {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            ))}

            {/* PROCESSING LOADING INDICATOR */}
            {isProcessing && (
              <div className="message-row assistant processing">
                <div className="avatar loading">
                  <RefreshCw size={14} className="spin-icon" />
                </div>
                <div className="message-bubble glass">
                  <div className="typing-loader">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                </div>
              </div>
            )}

            {/* RUNNING AUTOMATED DOM ACTIONS LIST */}
            {runningActions.length > 0 && (
              <div className="actions-tracker-container glass animate-fade-in">
                <div className="tracker-header">
                  <Terminal size={14} className="accent-color" />
                  <h4>Fila de Execução Autônoma</h4>
                </div>
                <div className="actions-list">
                  {runningActions.map((action) => (
                    <div key={action.id} className={`action-row-status ${action.status}`}>
                      <div className="action-indicator">
                        {action.status === 'pending' && <div className="dot-pending"></div>}
                        {action.status === 'running' && <RefreshCw size={12} className="spin-icon text-indigo" />}
                        {action.status === 'success' && <CheckCircle size={12} className="text-success" />}
                        {action.status === 'error' && <AlertCircle size={12} className="text-danger" />}
                      </div>
                      <div className="action-details">
                        <span className="action-type-tag">{action.type.toUpperCase()}</span>
                        <span className="action-selector-text truncate">{action.selector}</span>
                        {action.value && <span className="action-val-text">➔ "{action.value}"</span>}
                        {action.error && <p className="action-err-desc">{action.error}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* EXPANDED BLOCK DETAIL MODAL */}
      {expandedBlock && (
        <div className="modal-overlay animate-fade-in" onClick={() => { setExpandedBlock(null); handleToggleMaximize(false); }}>
          <div className={`modal-content ${isModalMaximized ? 'maximized' : ''}`} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-header-left">
                <span className={`badge-type ${expandedBlock.type}`}>{expandedBlock.type}</span>
                <h3 className="modal-title truncate">{expandedBlock.title}</h3>
              </div>
              <div className="modal-header-right">
                <button
                  type="button"
                  className="modal-action-btn copy-btn"
                  onClick={() => handleCopyText(expandedBlock.fullText)}
                  title="Copiar texto do documento"
                >
                  {copyFeedback ? <Check size={14} className="text-success" /> : <Copy size={14} />}
                  <span>{copyFeedback ? 'Copiado!' : 'Copiar'}</span>
                </button>
                <button
                  type="button"
                  className="modal-action-btn size-btn"
                  onClick={() => handleToggleMaximize(!isModalMaximized)}
                  title={isModalMaximized ? 'Restaurar tamanho' : 'Maximizar'}
                >
                  {isModalMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  <span>{isModalMaximized ? 'Minimizar' : 'Expandir'}</span>
                </button>
                <button className="close-btn" onClick={() => { setExpandedBlock(null); handleToggleMaximize(false); }}>
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="modal-body">
              <div className="paper-page paper-formatted">
                <div className="paper-content">
                  {renderMarkdown(expandedBlock.fullText)}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* INPUT AREA (Docked bottom) */}
      <footer className="footer-input-section glass">
        {contextBlocks.length > 0 && (
          <button
            type="button"
            className="resolution-btn"
            style={{ marginBottom: '12px', padding: '8px 16px', fontSize: '11px', boxShadow: '0 4px 10px rgba(79, 70, 229, 0.25)' }}
            onClick={handleSuggestResolution}
            disabled={isProcessing}
          >
            <Sparkles size={13} />
            <span>Sugerir Resolução de Processo</span>
          </button>
        )}
        <form onSubmit={handleSendMessage} className="input-form">
          <div className="assistant-input-bar">
            {/* Left expand button */}
            <button
              type="button"
              className="circle-input-btn"
              onClick={handleMapProcessTree}
              title="Mapear todo o Processo"
            >
              <Plus size={18} />
            </button>

            {/* Input textarea */}
            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder="Faça sua pergunta..."
              className="assistant-textarea"
            />

            {/* Right side group: Model selector & mic/send buttons */}
            <div className="input-right-actions">
              <div className="model-dropdown-container">
                <button
                  type="button"
                  className="model-select-pill"
                  onClick={() => setShowModelDropdown(!showModelDropdown)}
                >
                  <span>{model}</span>
                  <ChevronDown size={12} />
                </button>

                {showModelDropdown && (
                  <div className="model-dropdown-menu glass">
                    <button
                      type="button"
                      onClick={() => { setModel('Flash'); setShowModelDropdown(false); }}
                      className={model === 'Flash' ? 'active' : ''}
                    >
                      Modo Rápido (Flash)
                    </button>
                    <button
                      type="button"
                      onClick={() => { setModel('Pro'); setShowModelDropdown(false); }}
                      className={model === 'Pro' ? 'active' : ''}
                    >
                      Modo Avançado (Pro)
                    </button>
                  </div>
                )}
              </div>

              <button type="button" className="circle-input-btn mic-btn" title="Entrada de voz">
                <Mic size={16} />
              </button>

              <button
                type="submit"
                className={`send-submit-btn ${inputText.trim() ? 'active' : ''}`}
                disabled={!inputText.trim() || isProcessing}
              >
                <Send size={14} />
              </button>
            </div>
          </div>
        </form>
        <div className="footer-credits">
          <span>Auxiliar de IA • Automação Inteligente</span>
        </div>
      </footer>

      {/* EXTRA STYLES FOR THE MODAL */}
      <style jsx>{`
        .modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          width: 100vw;
          height: 100vh;
          background: rgba(8, 9, 13, 0.7);
          backdrop-filter: blur(8px);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 2000;
          padding: 24px;
        }

        .modal-content {
          width: 90%;
          max-width: 700px;
          height: 80vh;
          background: #14161f;
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          display: flex;
          flex-direction: column;
          box-shadow: 0 20px 40px rgba(0, 0, 0, 0.6);
          overflow: hidden;
          transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
        }

        .modal-content.maximized {
          width: 98vw;
          height: 96vh;
          max-width: none;
          max-height: none;
        }

        .modal-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 12px 20px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          background: #1c1e29;
        }

        .modal-header-left {
          display: flex;
          align-items: center;
          gap: 10px;
          max-width: 60%;
        }

        .modal-header-right {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .modal-badge {
          flex-shrink: 0;
        }

        .modal-title {
          font-size: 13px;
          font-weight: 600;
          color: #fff;
        }

        .modal-action-btn {
          background: rgba(255, 255, 255, 0.04);
          border: 1px solid rgba(255, 255, 255, 0.06);
          color: var(--text-secondary);
          padding: 6px 12px;
          border-radius: 6px;
          font-size: 11px;
          font-family: var(--font-main);
          font-weight: 500;
          display: flex;
          align-items: center;
          gap: 6px;
          cursor: pointer;
          transition: var(--transition-smooth);
        }

        .modal-action-btn:hover {
          background: rgba(79, 70, 229, 0.1);
          border-color: rgba(79, 70, 229, 0.3);
          color: #fff;
        }

        .modal-body {
          flex-grow: 1;
          overflow-y: auto;
          padding: 24px;
          background: #090a0f;
          display: flex;
          flex-direction: column;
          align-items: center;
        }

        .paper-page {
          background: #ffffff;
          color: #1f2937;
          width: 100%;
          max-width: 800px;
          padding: 40px;
          border-radius: 8px;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
          border: 1px solid #e5e7eb;
          margin-bottom: 24px;
          box-sizing: border-box;
          flex-shrink: 0;
        }

        .modal-pre-text {
          font-family: 'Courier New', Courier, monospace;
          font-size: 13px;
          color: #1f2937;
          line-height: 1.6;
          white-space: pre-wrap;
          word-wrap: break-word;
          text-align: justify;
        }

        .paper-formatted {
          font-family: Arial, sans-serif !important;
          font-size: 12pt !important;
          line-height: 1.6 !important;
          color: #1f2937 !important;
        }

        .paper-content {
          font-family: Arial, sans-serif !important;
          font-size: 12pt !important;
        }

        .paper-content p {
          font-family: Arial, sans-serif !important;
          font-size: 12pt !important;
          margin-bottom: 12px;
          line-height: 1.6;
          text-align: justify;
          color: #1f2937;
        }

        .paper-content .md-header {
          font-family: Arial, sans-serif !important;
          font-size: 14pt !important;
          font-weight: bold;
          margin-top: 20px;
          margin-bottom: 10px;
          color: #111827;
        }

        .paper-content .md-li {
          font-family: Arial, sans-serif !important;
          font-size: 12pt !important;
          margin-left: 24px;
          margin-bottom: 6px;
          list-style-type: disc;
          line-height: 1.6;
          color: #1f2937;
        }

        .paper-content strong {
          font-weight: bold;
          color: #111827;
        }

        /* Markdown Styles inside message bubbles */
        .message-text p {
          margin-bottom: 8px;
        }
        .message-text p:last-child {
          margin-bottom: 0;
        }
        .message-text strong {
          font-weight: 600;
          color: #fff;
        }
        .message-row.user .message-text strong {
          color: #fff;
        }
        .message-text li {
          margin-left: 16px;
          list-style-type: disc;
          margin-bottom: 4px;
        }
        .message-text li::marker {
          color: #818cf8;
        }
        .md-header {
          font-size: 14px;
          font-weight: 600;
          margin-top: 12px;
          margin-bottom: 6px;
          color: #fff;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          padding-bottom: 2px;
        }
      `}</style>
    </main>
  );
}
