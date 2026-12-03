// WebFly Background Service Worker

// 点击扩展图标时打开侧边栏
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.id) {
    await chrome.sidePanel.open({ tabId: tab.id });
  }
});

// 判断页面 URL 是否受浏览器脚本注入限制
function getRestrictionReason(url = '') {
  if (!url) {
    return '当前标签页无有效地址';
  }
  const lower = url.toLowerCase();
  if (
    lower.startsWith('chrome://')
    || lower.startsWith('edge://')
    || lower.startsWith('about:')
    || lower.startsWith('devtools://')
    || lower.startsWith('chrome-extension://')
    || lower.startsWith('moz-extension://')
    || lower.startsWith('view-source:')
  ) {
    return '浏览器内置页面不支持读取内容，但仍可直接自由对话';
  }
  if (lower.startsWith('https://chromewebstore.google.com/') || lower.startsWith('https://chrome.google.com/webstore')) {
    return 'Chrome 应用商店页面受安全策略限制无法提取内容，仍可直接自由对话';
  }
  return '';
}

// 注册右键快捷菜单
function registerContextMenus() {
  if (!chrome.contextMenus) return;

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'webfly-root',
      title: 'WebFly AI 助手',
      contexts: ['page', 'selection']
    });

    chrome.contextMenus.create({
      id: 'webfly-explain-selection',
      parentId: 'webfly-root',
      title: '💡 解释选中内容',
      contexts: ['selection']
    });

    chrome.contextMenus.create({
      id: 'webfly-translate-selection',
      parentId: 'webfly-root',
      title: '🌐 翻译选中内容',
      contexts: ['selection']
    });

    chrome.contextMenus.create({
      id: 'webfly-summarize-page',
      parentId: 'webfly-root',
      title: '📝 总结当前页面',
      contexts: ['page', 'selection']
    });
  });
}

if (chrome.contextMenus) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab?.id) return;

    const actionMap = {
      'webfly-explain-selection': {
        kind: 'selection',
        promptId: 'default-explain',
        label: '解释选中内容'
      },
      'webfly-translate-selection': {
        kind: 'selection',
        promptId: 'default-translation',
        label: '翻译选中内容'
      },
      'webfly-summarize-page': {
        kind: 'page',
        promptId: 'default-summary',
        label: '总结当前页面'
      }
    };

    const spec = actionMap[info.menuItemId];
    if (!spec) return;

    const payload = {
      ...spec,
      selectionText: info.selectionText || '',
      pageUrl: info.pageUrl || tab.url || '',
      tabId: tab.id,
      timestamp: Date.now()
    };

    try {
      await chrome.sidePanel.open({ tabId: tab.id });
    } catch (error) {
      console.warn('[WebFly] 打开侧边栏失败:', error);
    }

    // 同时写入本地暂存和广播消息，确保侧边栏无论刚打开还是已打开都能响应
    await chrome.storage.local.set({ pendingContextAction: payload });
    chrome.runtime.sendMessage({ type: 'CONTEXT_MENU_ACTION', payload }).catch(() => {});
  });
}

// 获取当前窗口的活动标签页
async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tabs && tabs[0]) {
    return tabs[0];
  }
  const fallbackTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return fallbackTabs?.[0] || null;
}

// 监听来自 sidepanel 的消息
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_PAGE_CONTENT') {
    (async () => {
      const currentTab = await getActiveTab();
      if (!currentTab) {
        sendResponse({ success: false, error: '当前没有可用的活动标签页' });
        return;
      }

      const restrictionReason = getRestrictionReason(currentTab.url);
      if (restrictionReason) {
        sendResponse({
          success: true,
          data: {
            title: currentTab.title || '受限页面',
            url: currentTab.url || '',
            content: '',
            selectedText: '',
            description: '',
            favIconUrl: currentTab.favIconUrl || '',
            restricted: true,
            restrictionReason,
            originalLength: 0,
            truncated: false
          }
        });
        return;
      }

      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: extractPageContent
        });

        const extracted = results?.[0]?.result;
        if (!extracted) {
          throw new Error('页面未返回可提取内容');
        }

        sendResponse({
          success: true,
          data: {
            ...extracted,
            title: extracted.title || currentTab.title || '未知页面',
            url: extracted.url || currentTab.url || '',
            favIconUrl: currentTab.favIconUrl || '',
            restricted: false,
            restrictionReason: ''
          }
        });
      } catch (error) {
        sendResponse({
          success: true,
          data: {
            title: currentTab.title || '当前页面',
            url: currentTab.url || '',
            content: '',
            selectedText: '',
            description: '',
            favIconUrl: currentTab.favIconUrl || '',
            restricted: true,
            restrictionReason: `无法提取页面正文（${error.message}），仍可直接对话`,
            originalLength: 0,
            truncated: false
          }
        });
      }
    })();
    return true;
  }

  if (message.type === 'GET_SELECTED_TEXT') {
    (async () => {
      const currentTab = await getActiveTab();
      if (!currentTab || getRestrictionReason(currentTab.url)) {
        sendResponse({ success: true, data: '' });
        return;
      }

      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: currentTab.id },
          func: () => (window.getSelection ? window.getSelection().toString().trim() : '')
        });
        sendResponse({ success: true, data: results?.[0]?.result || '' });
      } catch {
        sendResponse({ success: true, data: '' });
      }
    })();
    return true;
  }

  return false;
});

// 注入到页面执行的智能正文提取函数（保留标题、列表、代码块结构，过滤隐藏元素与噪声）
function extractPageContent() {
  const MAX_LENGTH = 40000;
  const title = (document.title || '').trim();
  const url = window.location.href;
  const selectedText = window.getSelection ? window.getSelection().toString().trim() : '';
  const description = (
    document.querySelector('meta[name="description"]')?.getAttribute('content')
    || document.querySelector('meta[property="og:description"]')?.getAttribute('content')
    || ''
  ).trim();

  const noisePattern = /\b(nav|navbar|header|footer|sidebar|aside|menu|comment|comments|cookie|banner|popup|modal|advert|ads|ad-|promo|recommend|related|share|social|toolbar|breadcrumb|pagination|toc)\b/i;

  function isElementVisible(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    if (!style) return true;
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (parseFloat(style.opacity) === 0 && el.offsetHeight === 0) return false;
    return true;
  }

  function getElementMetaString(el) {
    const classStr = typeof el.className === 'string' ? el.className : '';
    const idStr = typeof el.id === 'string' ? el.id : '';
    const roleStr = el.getAttribute('role') || '';
    return `${classStr} ${idStr} ${roleStr}`;
  }

  function scoreCandidate(el, semanticBonus = 1) {
    if (!isElementVisible(el)) return 0;
    const text = (el.innerText || '').trim();
    const len = text.length;
    if (len < 80) return 0;

    // 链接密度过高通常是导航页或列表页侧栏
    const links = el.querySelectorAll('a');
    let linkTextLen = 0;
    for (const a of links) {
      linkTextLen += (a.innerText || '').trim().length;
    }
    const linkDensity = Math.min(1, linkTextLen / Math.max(len, 1));
    const paragraphs = el.querySelectorAll('p, li, pre, h1, h2, h3, blockquote').length;

    let score = len * semanticBonus * (1 - linkDensity * 0.65);
    score += paragraphs * 35;

    if (noisePattern.test(getElementMetaString(el))) {
      score *= 0.25;
    }
    return score;
  }

  // 1. 评分所有语义化正文候选容器，而非匹配第一个就退出
  const semanticSelectors = [
    'article',
    '[role="main"]',
    'main',
    '.markdown-body',
    '.article-content',
    '.post-content',
    '.entry-content',
    '.blog-content',
    '.blog-post',
    '.post-body',
    '.prose',
    '[class*="Post_content"]',
    '[class*="article-body"]',
    '[class*="RichText"]',
    '#article-content',
    '#content',
    '.content'
  ];

  const seen = new Set();
  let bestElement = null;
  let bestScore = 0;

  for (const selector of semanticSelectors) {
    let elements;
    try {
      elements = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const el of elements) {
      if (seen.has(el)) continue;
      seen.add(el);
      const bonus = (selector === 'article' || selector === 'main' || selector === '[role="main"]' || selector === '.markdown-body')
        ? 1.35
        : 1.15;
      const score = scoreCandidate(el, bonus);
      if (score > bestScore) {
        bestScore = score;
        bestElement = el;
      }
    }
  }

  // 2. 若未找到高置信正文容器，退回全文块密度检测
  if (!bestElement || bestScore < 400) {
    const candidates = document.querySelectorAll('div, section, article');
    for (const el of candidates) {
      if (seen.has(el)) continue;
      if (noisePattern.test(getElementMetaString(el))) continue;
      const score = scoreCandidate(el, 1);
      if (score > bestScore) {
        bestScore = score;
        bestElement = el;
      }
    }
  }

  const rootElement = bestElement || document.body;

  // 在原始 DOM 中标记隐藏元素，避免 clone 后 getComputedStyle 失效
  const hiddenAttr = 'data-webfly-hidden';
  const markedHidden = [];
  if (rootElement && rootElement.querySelectorAll) {
    const allDescendants = rootElement.querySelectorAll('*');
    for (const node of allDescendants) {
      if (!isElementVisible(node)) {
        node.setAttribute(hiddenAttr, '1');
        markedHidden.push(node);
      }
    }
  }

  const clone = rootElement.cloneNode(true);

  // 立即清理原始 DOM 上的临时标记
  for (const node of markedHidden) {
    node.removeAttribute(hiddenAttr);
  }

  // 移除非正文节点
  const unwantedSelectors = [
    `[${hiddenAttr}="1"]`,
    'script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas',
    'button', 'input', 'select', 'textarea', 'form',
    'nav', 'footer', 'aside',
    '.sidebar', '.advertisement', '.ads', '.ad', '.comments', '#comments',
    '.related-posts', '.share-buttons', '.social-share', '.cookie-banner',
    '[role="navigation"]', '[role="complementary"]', '[role="banner"]', '[role="contentinfo"]'
  ];

  unwantedSelectors.forEach((selector) => {
    try {
      clone.querySelectorAll(selector).forEach((el) => el.remove());
    } catch {
      // 忽略无效选择器
    }
  });

  // 结构化提取正文（保留标题层级、列表、引用与代码块）
  function extractStructuredText(element) {
    const chunks = [];
    const blockTags = new Set([
      'P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'MAIN', 'FIGURE', 'FIGCAPTION', 'TABLE', 'HR'
    ]);

    function pushText(str) {
      if (str) chunks.push(str);
    }

    function traverse(node, inPre = false) {
      if (!node) return;

      if (node.nodeType === Node.TEXT_NODE) {
        if (inPre) {
          pushText(node.textContent || '');
        } else {
          const normalized = (node.textContent || '').replace(/\s+/g, ' ');
          if (normalized.trim()) {
            pushText(normalized);
          }
        }
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tag = node.tagName;

      if (tag === 'BR') {
        pushText('\n');
        return;
      }

      if (tag === 'PRE') {
        const codeEl = node.querySelector('code');
        const langMatch = (codeEl?.className || '').match(/language-([a-z0-9_+-]+)/i);
        const lang = langMatch ? langMatch[1] : '';
        const codeText = (codeEl ? codeEl.textContent : node.textContent || '').replace(/\n+$/, '');
        if (codeText.trim()) {
          pushText(`\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`);
        }
        return;
      }

      if (/^H[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        const headingText = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (headingText) {
          pushText(`\n\n${'#'.repeat(level)} ${headingText}\n\n`);
        }
        return;
      }

      if (tag === 'LI') {
        pushText('\n- ');
        for (const child of node.childNodes) {
          traverse(child, inPre);
        }
        pushText('\n');
        return;
      }

      if (tag === 'BLOCKQUOTE') {
        const quoteText = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (quoteText) {
          pushText(`\n\n> ${quoteText}\n\n`);
        }
        return;
      }

      if (tag === 'TR') {
        const cells = Array.from(node.querySelectorAll(':scope > th, :scope > td'))
          .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        if (cells.length > 0) {
          pushText(`\n| ${cells.join(' | ')} |\n`);
        }
        return;
      }

      const isBlock = blockTags.has(tag);
      if (isBlock) pushText('\n\n');
      for (const child of node.childNodes) {
        traverse(child, inPre);
      }
      if (isBlock) pushText('\n\n');
    }

    traverse(element, false);

    return chunks
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  let extracted = extractStructuredText(clone);
  // 若结构化提取过短（例如复杂 SPA/Shadow 文本），退回 innerText
  if (extracted.length < 80) {
    extracted = (rootElement.innerText || document.body?.innerText || '').trim();
  }

  const originalLength = extracted.length;
  const truncated = originalLength > MAX_LENGTH;
  const content = truncated ? extracted.slice(0, MAX_LENGTH) : extracted;

  return {
    title,
    url,
    description,
    content,
    selectedText,
    originalLength,
    truncated,
    favIconUrl: ''
  };
}

// 扩展安装或更新时的处理
chrome.runtime.onInstalled.addListener((details) => {
  registerContextMenus();

  if (details.reason === 'install') {
    chrome.storage.local.set({
      providers: [],
      activeProviderId: null
    });

    chrome.storage.sync.set({
      prompts: getDefaultPrompts(),
      theme: 'auto',
      contextMaxChars: 24000
    });
  } else if (details.reason === 'update') {
    chrome.storage.sync.get(['prompts'], (result) => {
      const prompts = result.prompts || [];
      const mergedPrompts = mergeMissingBuiltinPrompts(prompts, getDefaultPrompts());
      chrome.storage.sync.set({ prompts: mergedPrompts });
    });
  }
});

// 浏览器启动时确保右键菜单已注册
chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
});

function getDefaultPrompts() {
  return [
    {
      id: 'default-summary',
      name: '总结',
      icon: '📝',
      content: '请用简体中文总结当前网页的核心内容，不要遗漏关键事实、数据与结论，使用清晰的 Markdown 结构输出。\n\n要求：\n- 直接切入要点，避免“本文介绍了”“作者认为”等生硬套话。\n- 优先提炼关键观点、背景逻辑与可执行结论。\n\n页面标题：{{title}}\n页面链接：{{url}}\n页面内容：\n{{content}}'
    },
    {
      id: 'default-translation',
      name: '翻译',
      icon: '🌐',
      content: '请准确、自然地翻译以下内容：若原文主要为中文则译为地道英文，若原文为外文则译为流畅简体中文。保留原有标题与段落结构，无需额外解释，直接输出译文。\n\n若用户有选中内容则优先翻译选中内容，否则翻译页面正文。\n\n选中内容：{{selection}}\n页面标题：{{title}}\n页面内容：\n{{content}}'
    },
    {
      id: 'default-explain',
      name: '深度解读',
      icon: '💡',
      content: '请用通俗清晰的方式解读以下内容的核心概念、底层逻辑和隐含前提，并指出值得关注或可能存在局限的地方（用简体中文回答）。\n\n若有选中内容则重点解读选中片段，否则解读整页核心内容。\n\n选中内容：{{selection}}\n页面标题：{{title}}\n页面内容：\n{{content}}'
    },
    {
      id: 'default-mermaid',
      name: '思维图',
      icon: '📊',
      content: '# Role：数据视觉化工程师\n\n## Task：\n请分析当前页面的内容，用 Mermaid 语法创建 1-2 张最适合可视化核心信息的图表（如流程图 flowchart、时序图 sequenceDiagram、思维导图 mindmap、状态图 stateDiagram-v2 等）。\n\n## Rules：\n1. 生成的 Mermaid 代码块必须包含在 ```mermaid 代码块中。\n2. 边标签 `|...|` 内部只使用纯文本，不要出现括号、列表符号或 Markdown。\n3. 节点文本若包含括号或特殊字符，必须用双引号包裹，例如 `A["React 组件 (JSX)"]`。\n4. 节点内引号用 `&quot;` 转义，不要直接写未转义双引号。\n5. 节点内优先使用简洁中文，避免过长句子。\n\n## 输出格式\n直接输出中文 Mermaid 代码块，不要附加多余解释。\n\n页面标题：{{title}}\n页面链接：{{url}}\n页面内容：\n{{content}}'
    }
  ];
}

function mergeMissingBuiltinPrompts(existingPrompts, builtinPrompts) {
  const existingIds = new Set(existingPrompts.map(prompt => prompt.id));
  const missingBuiltinPrompts = builtinPrompts.filter(prompt => !existingIds.has(prompt.id));
  return [...existingPrompts, ...missingBuiltinPrompts];
}
