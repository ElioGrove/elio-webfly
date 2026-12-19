// WebFly Markdown Module
// Markdown 渲染封装 + 代码块复制 + Mermaid 图表支持 + 安全清理

const Markdown = {
    mermaidInitialized: false,
    currentMermaidTheme: 'default',
    mermaidIdCounter: 0,
    allowedTags: new Set([
        'p', 'br', 'strong', 'b', 'em', 'i', 'u',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li',
        'blockquote', 'pre', 'code',
        'a',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
        'hr', 'del', 'sup', 'sub'
    ]),
    unwrapTags: new Set(['div', 'span']),
    dropTags: new Set([
        'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
        'textarea', 'select', 'option', 'link', 'meta', 'base'
    ]),
    allowedAttributes: {
        a: new Set(['href', 'title', 'target', 'rel']),
        code: new Set(['class']),
        td: new Set(['colspan', 'rowspan']),
        th: new Set(['colspan', 'rowspan'])
    },

    // 初始化 marked 和 mermaid 配置
    init() {
        if (typeof marked !== 'undefined') {
            marked.setOptions({
                breaks: true,
                gfm: true,
                headerIds: false,
                mangle: false
            });
        }

        this.initMermaid(this.detectDarkMode());
    },

    detectDarkMode() {
        if (typeof document === 'undefined') return false;
        const themeAttr = document.documentElement.getAttribute('data-theme');
        if (themeAttr === 'dark') return true;
        if (themeAttr === 'light') return false;
        return typeof window !== 'undefined'
            && window.matchMedia
            && window.matchMedia('(prefers-color-scheme: dark)').matches;
    },

    // 初始化或切换 Mermaid 主题
    initMermaid(isDark = false) {
        if (typeof mermaid === 'undefined') return;
        const targetTheme = isDark ? 'dark' : 'default';

        if (!this.mermaidInitialized || this.currentMermaidTheme !== targetTheme) {
            mermaid.initialize({
                startOnLoad: false,
                theme: targetTheme,
                securityLevel: 'strict',
                suppressErrorRendering: true,
                flowchart: {
                    htmlLabels: true
                },
                fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
            });
            this.mermaidInitialized = true;
            this.currentMermaidTheme = targetTheme;
        }
    },

    setTheme(isDark) {
        this.initMermaid(isDark);
    },

    // 渲染 Markdown 为 HTML
    render(text) {
        if (!text) return '';

        if (typeof marked !== 'undefined') {
            try {
                return marked.parse(text);
            } catch (e) {
                console.error('Markdown 渲染错误:', e);
                return this.escapeHtml(text);
            }
        }

        return this.simpleRender(text);
    },

    // 简单的 Markdown 渲染（后备方案）
    simpleRender(text) {
        let html = this.escapeHtml(text);
        html = html.replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code class="language-$1">$2</code></pre>');
        html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
        html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
        html = html.replace(/\n/g, '<br>');
        return html;
    },

    // HTML 转义
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text ?? '';
        return div.innerHTML;
    },

    // 渲染消息内容（带安全清理）
    renderMessage(text) {
        let html = this.render(text);
        html = this.sanitizeHtml(html);
        return html;
    },

    // 为代码块添加语言标签和一键复制按钮
    enhanceCodeBlocks(container) {
        if (!container) return;

        const preBlocks = container.querySelectorAll('pre');
        for (const pre of preBlocks) {
            if (pre.closest('.code-block-wrapper') || pre.classList.contains('mermaid-rendered')) {
                continue;
            }
            const codeEl = pre.querySelector('code');
            if (!codeEl) continue;
            if (codeEl.classList.contains('language-mermaid')) continue;

            const langClass = Array.from(codeEl.classList).find(c => c.startsWith('language-'));
            const lang = langClass ? langClass.replace('language-', '') : 'code';

            const wrapper = document.createElement('div');
            wrapper.className = 'code-block-wrapper';

            const header = document.createElement('div');
            header.className = 'code-block-header';

            const langBadge = document.createElement('span');
            langBadge.className = 'code-lang';
            langBadge.textContent = lang;

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'code-copy-btn';
            copyBtn.textContent = '复制';
            copyBtn.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(codeEl.textContent || '');
                    copyBtn.textContent = '已复制';
                    copyBtn.classList.add('copied');
                    setTimeout(() => {
                        copyBtn.textContent = '复制';
                        copyBtn.classList.remove('copied');
                    }, 1800);
                } catch {
                    copyBtn.textContent = '失败';
                    setTimeout(() => {
                        copyBtn.textContent = '复制';
                    }, 1800);
                }
            });

            header.append(langBadge, copyBtn);
            pre.parentNode.insertBefore(wrapper, pre);
            wrapper.append(header, pre);
        }
    },

    // 渲染 Mermaid 图表（带放大、复制源码、下载 SVG 工具栏）
    async renderMermaidInElement(container) {
        if (!container) return;

        // 先增强普通代码块
        this.enhanceCodeBlocks(container);

        if (typeof mermaid === 'undefined') return;
        this.initMermaid(this.detectDarkMode());

        const codeBlocks = container.querySelectorAll('pre code.language-mermaid');

        for (const codeBlock of codeBlocks) {
            const pre = codeBlock.parentElement;
            if (!pre || pre.classList.contains('mermaid-rendered')) continue;

            const code = codeBlock.textContent.trim();
            if (!code) continue;

            const id = `mermaid-${Date.now()}-${this.mermaidIdCounter++}`;
            try {
                const { svg } = await mermaid.render(id, code);
                const safeSvg = this.sanitizeSvg(svg);
                if (!safeSvg) {
                    throw new Error('生成的 Mermaid SVG 不安全');
                }

                const wrapper = document.createElement('div');
                wrapper.className = 'mermaid-wrapper';

                const toolbar = document.createElement('div');
                toolbar.className = 'mermaid-toolbar';

                const label = document.createElement('span');
                label.className = 'mermaid-label';
                label.textContent = 'Mermaid 图表';

                const actions = document.createElement('div');
                actions.className = 'mermaid-actions';

                const zoomBtn = document.createElement('button');
                zoomBtn.type = 'button';
                zoomBtn.className = 'mermaid-action-btn';
                zoomBtn.textContent = '放大';
                zoomBtn.addEventListener('click', () => {
                    this.openMermaidModal(safeSvg.cloneNode(true), code);
                });

                const copyBtn = document.createElement('button');
                copyBtn.type = 'button';
                copyBtn.className = 'mermaid-action-btn';
                copyBtn.textContent = '复制源码';
                copyBtn.addEventListener('click', async () => {
                    try {
                        await navigator.clipboard.writeText(code);
                        copyBtn.textContent = '已复制';
                        setTimeout(() => { copyBtn.textContent = '复制源码'; }, 1800);
                    } catch {
                        copyBtn.textContent = '失败';
                        setTimeout(() => { copyBtn.textContent = '复制源码'; }, 1800);
                    }
                });

                const downloadBtn = document.createElement('button');
                downloadBtn.type = 'button';
                downloadBtn.className = 'mermaid-action-btn';
                downloadBtn.textContent = '下载 SVG';
                downloadBtn.addEventListener('click', () => {
                    const serializer = new XMLSerializer();
                    const svgStr = serializer.serializeToString(safeSvg);
                    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `webfly-diagram-${Date.now()}.svg`;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                });

                actions.append(zoomBtn, copyBtn, downloadBtn);
                toolbar.append(label, actions);

                const mermaidContainer = document.createElement('div');
                mermaidContainer.className = 'mermaid-container';
                mermaidContainer.appendChild(safeSvg);

                wrapper.append(toolbar, mermaidContainer);
                pre.replaceWith(wrapper);
            } catch (e) {
                console.warn('[WebFly] Mermaid 渲染错误:', e);
                // 清理 Mermaid 可能挂载到 body 的残留错误容器
                const orphan = document.getElementById(`d${id}`);
                if (orphan) orphan.remove();

                pre.classList.add('mermaid-rendered', 'mermaid-error');
                const note = document.createElement('div');
                note.className = 'mermaid-error-note';
                note.textContent = '⚠️ 图表语法暂无法渲染，已保留原始 Mermaid 代码';
                pre.parentNode?.insertBefore(note, pre);
                this.enhanceCodeBlocks(container);
            }
        }
    },

    openMermaidModal(svgNode, rawCode) {
        const modal = document.getElementById('mermaid-modal');
        const body = document.getElementById('mermaid-modal-body');
        const copyBtn = document.getElementById('mermaid-modal-copy');
        if (!modal || !body) return;

        body.innerHTML = '';
        body.appendChild(svgNode);
        if (copyBtn) {
            copyBtn.onclick = async () => {
                try {
                    await navigator.clipboard.writeText(rawCode);
                    copyBtn.textContent = '已复制源码';
                    setTimeout(() => { copyBtn.textContent = '复制源码'; }, 1800);
                } catch {
                    // ignore
                }
            };
        }
        modal.classList.remove('hidden');
    },

    // 白名单 HTML 清理
    sanitizeHtml(html) {
        const template = document.createElement('template');
        template.innerHTML = html;
        this.sanitizeNodeTree(template.content);
        return template.innerHTML;
    },

    sanitizeNodeTree(root) {
        const children = Array.from(root.childNodes);
        for (const child of children) {
            if (child.nodeType === Node.TEXT_NODE) {
                continue;
            }

            if (child.nodeType !== Node.ELEMENT_NODE) {
                child.remove();
                continue;
            }

            const tagName = child.tagName.toLowerCase();

            if (this.dropTags.has(tagName)) {
                child.remove();
                continue;
            }

            if (this.unwrapTags.has(tagName)) {
                this.sanitizeNodeTree(child);
                this.unwrapElement(child);
                continue;
            }

            if (!this.allowedTags.has(tagName)) {
                const textNode = document.createTextNode(child.textContent || '');
                child.replaceWith(textNode);
                continue;
            }

            this.sanitizeElement(child, tagName);
            this.sanitizeNodeTree(child);
        }
    },

    sanitizeElement(element, tagName) {
        const allowedAttributes = this.allowedAttributes[tagName] || new Set();

        for (const attr of Array.from(element.attributes)) {
            const attrName = attr.name.toLowerCase();
            const attrValue = attr.value;

            if (attrName.startsWith('on') || attrName === 'style') {
                element.removeAttribute(attr.name);
                continue;
            }

            if (!allowedAttributes.has(attrName)) {
                element.removeAttribute(attr.name);
                continue;
            }

            if (tagName === 'a' && attrName === 'href') {
                const safeUrl = this.sanitizeUrl(attrValue, false);
                if (safeUrl) {
                    element.setAttribute('href', safeUrl);
                } else {
                    element.removeAttribute('href');
                }
            }

            if (tagName === 'code' && attrName === 'class') {
                const safeClass = attrValue
                    .split(/\s+/)
                    .find(className => /^language-[a-z0-9_+-]+$/i.test(className));

                if (safeClass) {
                    element.setAttribute('class', safeClass);
                } else {
                    element.removeAttribute('class');
                }
            }
        }

        if (tagName === 'a') {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer');
        }
    },

    sanitizeUrl(url, allowDataImage = false) {
        if (!url) return '';

        const trimmedUrl = url.trim();
        if (trimmedUrl.startsWith('#')) {
            return trimmedUrl;
        }

        try {
            const parsedUrl = new URL(trimmedUrl, window.location.href);
            const protocol = parsedUrl.protocol.toLowerCase();
            const isSafeProtocol = protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:';

            if (isSafeProtocol) {
                return parsedUrl.toString();
            }
        } catch {
            if (allowDataImage && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(trimmedUrl)) {
                return trimmedUrl;
            }
        }

        return '';
    },

    unwrapElement(element) {
        const fragment = document.createDocumentFragment();
        while (element.firstChild) {
            fragment.appendChild(element.firstChild);
        }
        element.replaceWith(fragment);
    },

    sanitizeSvg(svg) {
        const parser = new DOMParser();
        const svgDocument = parser.parseFromString(svg, 'image/svg+xml');
        const parseError = svgDocument.querySelector('parsererror');
        const svgElement = svgDocument.documentElement;

        if (parseError || !svgElement || svgElement.tagName.toLowerCase() !== 'svg') {
            return null;
        }

        this.sanitizeSvgNode(svgElement);
        return document.importNode(svgElement, true);
    },

    sanitizeSvgNode(node) {
        for (const attribute of Array.from(node.attributes || [])) {
            const attributeName = attribute.name.toLowerCase();
            const attributeValue = attribute.value.trim();

            if (attributeName.startsWith('on')) {
                node.removeAttribute(attribute.name);
                continue;
            }

            if (attributeName === 'style') {
                const safeStyle = this.sanitizeStyleValue(attributeValue);
                if (safeStyle) {
                    node.setAttribute(attribute.name, safeStyle);
                } else {
                    node.removeAttribute(attribute.name);
                }
                continue;
            }

            if ((attributeName === 'href' || attributeName === 'xlink:href')
                && /^javascript:/i.test(attributeValue)) {
                node.removeAttribute(attribute.name);
            }
        }

        for (const child of Array.from(node.childNodes)) {
            if (child.nodeType === Node.ELEMENT_NODE) {
                const childTagName = child.tagName.toLowerCase();
                if (childTagName === 'script' || childTagName === 'iframe'
                    || childTagName === 'object' || childTagName === 'embed') {
                    child.remove();
                    continue;
                }
                this.sanitizeSvgNode(child);
            }
        }
    },

    sanitizeStyleValue(styleValue) {
        if (!styleValue) return '';
        const normalizedStyle = styleValue.replace(/\s+/g, ' ').trim();
        const hasUnsafeContent = /expression\s*\(|javascript:|@import|behavior\s*:|url\s*\(\s*['"]?\s*javascript:/i.test(normalizedStyle);
        return hasUnsafeContent ? '' : normalizedStyle;
    }
};

document.addEventListener('DOMContentLoaded', () => {
    Markdown.init();
});

window.Markdown = Markdown;
