// WebFly Chat Component
// 聊天核心逻辑：流式响应、思考过程折叠、停止/重试、上下文关联、快捷切换模型

const Chat = {
    messages: [],
    isLoading: false,
    currentProvider: null,
    allProviders: [],
    pageContent: null,
    currentNormalizedUrl: '',
    includePageContext: true,
    sessionThinkingOverride: null, // null | 'on' | 'off'
    activeRequest: null,
    loadSequence: 0,
    pageLoading: false,
    pendingHistory: null,
    contextMaxChars: 24000,
    pendingRenderFrame: null,

    async init() {
        this.messagesContainer = document.getElementById('messages');
        this.userInput = document.getElementById('user-input');
        this.sendBtn = document.getElementById('send-btn');
        this.clearChatBtn = document.getElementById('clear-chat-btn');
        this.copyLinkBtn = document.getElementById('copy-link-btn');
        this.copyMarkdownLinkBtn = document.getElementById('copy-markdown-link-btn');
        this.copyPageBtn = document.getElementById('copy-page-btn');
        this.downloadIconBtn = document.getElementById('download-icon-btn');

        this.pageContextCard = document.getElementById('page-context-card');
        this.pageFavicon = document.getElementById('page-favicon');
        this.pageTitle = document.getElementById('page-title');
        this.pageMeta = document.getElementById('page-meta');
        this.refreshContextBtn = document.getElementById('refresh-context-btn');
        this.toggleContextBtn = document.getElementById('toggle-context-btn');
        this.contextRestoreBar = document.getElementById('context-restore-bar');
        this.restoreContextBtn = document.getElementById('restore-context-btn');

        this.modelSwitcherBtn = document.getElementById('model-switcher-btn');
        this.modelSwitcherMenu = document.getElementById('model-switcher-menu');
        this.activeProviderIcon = document.getElementById('active-provider-icon');
        this.activeModelName = document.getElementById('active-model-name');
        this.thinkingToggleBtn = document.getElementById('thinking-toggle-btn');

        this.bindEvents();

        this.contextMaxChars = await Storage.getContextMaxChars();
        await this.loadProvider();
        // 监听当前窗口标签页切换
        chrome.tabs.onActivated.addListener((activeInfo) => {
            chrome.windows.getCurrent((win) => {
                if (!win || win.id === activeInfo.windowId) {
                    this.loadPageInfo();
                }
            });
        });

        // 仅监听当前活动标签页的加载完成或 SPA URL 变化，避免后台标签打断当前对话
        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
            if (!tab?.active) return;
            if (changeInfo.status !== 'complete' && !changeInfo.url) return;
            chrome.windows.getCurrent((win) => {
                if (!win || win.id === tab.windowId) {
                    this.loadPageInfo();
                }
            });
        });

        // 监听右键菜单动作
        chrome.runtime.onMessage.addListener((message) => {
            if (message?.type === 'CONTEXT_MENU_ACTION' && message.payload) {
                this.handleContextMenuAction(message.payload);
            }
        });
        await this.loadPageInfo({ forceReloadHistory: true });
        await this.consumePendingContextAction();
    },

    bindEvents() {
        // 发送 / 停止按钮
        this.sendBtn.addEventListener('click', () => {
            if (this.isLoading) {
                this.stopGeneration();
            } else {
                this.sendMessage();
            }
        });

        // 回车发送（防止中文输入法候选词回车误触发）
        this.userInput.addEventListener('keydown', (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!this.isLoading) {
                    this.sendMessage();
                }
            }
        });

        // 自动调整输入框高度
        this.userInput.addEventListener('input', () => {
            this.userInput.style.height = 'auto';
            this.userInput.style.height = Math.min(this.userInput.scrollHeight, 140) + 'px';
        });

        // 顶部快捷操作
        this.clearChatBtn?.addEventListener('click', () => this.clearChat());
        this.copyLinkBtn?.addEventListener('click', () => this.copyPageTitleAndUrl());
        this.copyMarkdownLinkBtn?.addEventListener('click', () => this.copyPageMarkdownLink());
        this.copyPageBtn?.addEventListener('click', () => this.copyPageContent());
        this.downloadIconBtn?.addEventListener('click', () => this.downloadPageIcon());

        // 页面上下文卡片操作
        this.refreshContextBtn?.addEventListener('click', async () => {
            await this.loadPageInfo({ forceExtract: true });
            this.showToast('已重新提取当前页面内容');
        });

        this.toggleContextBtn?.addEventListener('click', () => {
            this.setIncludePageContext(false);
        });

        this.restoreContextBtn?.addEventListener('click', () => {
            this.setIncludePageContext(true);
        });

        // 深度思考开关
        this.thinkingToggleBtn?.addEventListener('click', () => {
            const currentOn = this.getEffectiveThinkingMode() === 'on';
            this.sessionThinkingOverride = currentOn ? 'off' : 'on';
            this.updateThinkingToggleUI();
            this.showToast(this.sessionThinkingOverride === 'on' ? '已开启深度思考模式' : '已关闭深度思考模式');
        });

        // 模型快捷切换弹窗
        this.modelSwitcherBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!this.allProviders.length) {
                window.App?.openSettings?.('providers');
                return;
            }
            const isHidden = this.modelSwitcherMenu.classList.contains('hidden');
            if (isHidden) {
                this.renderModelSwitcherMenu();
                this.modelSwitcherMenu.classList.remove('hidden');
            } else {
                this.modelSwitcherMenu.classList.add('hidden');
            }
        });

        document.addEventListener('click', (e) => {
            if (this.modelSwitcherMenu && !this.modelSwitcherMenu.classList.contains('hidden')) {
                if (!e.target.closest('.model-switcher-wrapper')) {
                    this.modelSwitcherMenu.classList.add('hidden');
                }
            }
        });
    },

    // ===== 提供商与模型快捷切换 =====

    async loadProvider() {
        this.allProviders = await Storage.getProviders();
        this.currentProvider = await Storage.getActiveProvider();
        this.sessionThinkingOverride = null;
        this.updateModelSwitcherUI();
        this.updateThinkingToggleUI();
    },

    async refreshProvider() {
        this.contextMaxChars = await Storage.getContextMaxChars();
        await this.loadProvider();
        if (this.messages.length === 0) {
            this.renderMessages();
        }
    },

    getEffectiveThinkingMode() {
        if (!this.currentProvider) return 'off';
        if (this.sessionThinkingOverride) return this.sessionThinkingOverride;
        return this.currentProvider.thinkingMode === 'on' ? 'on' : 'off';
    },

    updateModelSwitcherUI() {
        if (!this.activeProviderIcon || !this.activeModelName) return;
        if (!this.currentProvider) {
            this.activeProviderIcon.textContent = '⚙️';
            this.activeModelName.textContent = '配置 AI 模型';
            this.modelSwitcherBtn?.classList.add('unconfigured');
            return;
        }

        const preset = API.presets[this.currentProvider.type];
        this.activeProviderIcon.textContent = preset?.icon || '🤖';
        this.activeModelName.textContent = this.currentProvider.model || this.currentProvider.name || '未命名模型';
        this.modelSwitcherBtn?.classList.remove('unconfigured');
    },

    updateThinkingToggleUI() {
        if (!this.thinkingToggleBtn) return;
        const supported = this.currentProvider && API.supportsThinkingToggle(this.currentProvider);
        if (!supported) {
            this.thinkingToggleBtn.classList.add('hidden');
            return;
        }

        this.thinkingToggleBtn.classList.remove('hidden');
        const isOn = this.getEffectiveThinkingMode() === 'on';
        this.thinkingToggleBtn.classList.toggle('active', isOn);
        this.thinkingToggleBtn.title = isOn ? '深度思考已开启，点击关闭' : '深度思考已关闭，点击开启';
    },

    renderModelSwitcherMenu() {
        if (!this.modelSwitcherMenu) return;
        this.modelSwitcherMenu.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'switcher-section-title';
        header.textContent = '已配置的模型服务';
        this.modelSwitcherMenu.appendChild(header);

        this.allProviders.forEach(provider => {
            const isActive = this.currentProvider?.id === provider.id;
            const item = document.createElement('button');
            item.type = 'button';
            item.className = `switcher-item ${isActive ? 'active' : ''}`;

            const preset = API.presets[provider.type];
            const icon = document.createElement('span');
            icon.className = 'switcher-item-icon';
            icon.textContent = preset?.icon || '🤖';

            const info = document.createElement('div');
            info.className = 'switcher-item-info';

            const nameEl = document.createElement('div');
            nameEl.className = 'switcher-item-name';
            nameEl.textContent = provider.name || preset?.name || '自定义';

            const modelEl = document.createElement('div');
            modelEl.className = 'switcher-item-model';
            modelEl.textContent = provider.model || '';

            info.append(nameEl, modelEl);
            item.append(icon, info);

            if (isActive) {
                const check = document.createElement('span');
                check.className = 'switcher-check';
                check.textContent = '✓';
                item.appendChild(check);
            }

            item.addEventListener('click', async () => {
                await Storage.setActiveProvider(provider.id);
                await this.loadProvider();
                this.modelSwitcherMenu.classList.add('hidden');
                this.showToast(`已切换至 ${provider.name} · ${provider.model}`);
            });

            this.modelSwitcherMenu.appendChild(item);
        });

        // 当前提供商的快速换模型区（如 DeepSeek 在 chat/reasoner 间切换，Qwen 在 3.8-plus/flash/max 间切换）
        if (this.currentProvider) {
            const presetModels = API.presets[this.currentProvider.type]?.models || [];
            const customModels = Array.isArray(this.currentProvider.models) ? this.currentProvider.models : [];
            const quickModels = Array.from(new Set([
                this.currentProvider.model,
                ...customModels,
                ...presetModels
            ].filter(Boolean))).slice(0, 6);

            if (quickModels.length > 1) {
                const divider = document.createElement('div');
                divider.className = 'switcher-divider';
                this.modelSwitcherMenu.appendChild(divider);

                const subTitle = document.createElement('div');
                subTitle.className = 'switcher-section-title';
                subTitle.textContent = `快速切换 ${this.currentProvider.name} 模型`;
                this.modelSwitcherMenu.appendChild(subTitle);

                const chipsWrap = document.createElement('div');
                chipsWrap.className = 'switcher-model-chips';

                quickModels.forEach(modelId => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = `switcher-model-chip ${modelId === this.currentProvider.model ? 'active' : ''}`;
                    chip.textContent = modelId;
                    chip.addEventListener('click', async () => {
                        await Storage.updateProvider(this.currentProvider.id, { model: modelId });
                        await this.loadProvider();
                        this.modelSwitcherMenu.classList.add('hidden');
                        this.showToast(`已切换模型：${modelId}`);
                    });
                    chipsWrap.appendChild(chip);
                });

                this.modelSwitcherMenu.appendChild(chipsWrap);
            }
        }

        const footerDivider = document.createElement('div');
        footerDivider.className = 'switcher-divider';
        this.modelSwitcherMenu.appendChild(footerDivider);

        const manageBtn = document.createElement('button');
        manageBtn.type = 'button';
        manageBtn.className = 'switcher-manage-btn';
        manageBtn.textContent = '⚙️ 管理模型与 API Key';
        manageBtn.addEventListener('click', () => {
            this.modelSwitcherMenu.classList.add('hidden');
            window.App?.openSettings?.('providers');
        });
        this.modelSwitcherMenu.appendChild(manageBtn);
    },

    // ===== 页面上下文加载与管理 =====

    setIncludePageContext(enabled) {
        this.includePageContext = Boolean(enabled);
        this.pageContextCard?.classList.toggle('hidden', !this.includePageContext);
        this.contextRestoreBar?.classList.toggle('hidden', this.includePageContext);
    },

    async loadPageInfo(options = {}) {
        const seq = ++this.loadSequence;
        this.pageLoading = true;
        try {
            const response = await chrome.runtime.sendMessage({ type: 'GET_PAGE_CONTENT' });
            if (seq !== this.loadSequence) return;

            if (response && response.success && response.data) {
                const data = response.data;
                const newNormalizedUrl = Storage.normalizeUrlForHistory(data.url || '');
                const urlChanged = this.currentNormalizedUrl !== newNormalizedUrl;

                if (urlChanged) {
                    this.abortActiveRequest('页面已切换，已取消当前请求');
                }

                this.pageContent = data;
                this.renderPageContextCard(data);

                if (urlChanged || options.forceReloadHistory) {
                    this.currentNormalizedUrl = newNormalizedUrl;
                    await this.loadHistory();
                } else if (this.pendingHistory) {
                    await this.pendingHistory;
                }
            } else {
                throw new Error(response?.error || '无法获取当前标签页信息');
            }
        } catch (error) {
            if (seq !== this.loadSequence) return;
            this.resetConversation();
            this.currentNormalizedUrl = '';
            this.pageContent = null;
            this.pageTitle.textContent = '无法获取页面信息';
            this.pageMeta.textContent = error?.message || '';
        } finally {
            if (seq === this.loadSequence) this.pageLoading = false;
        }
    },

    renderPageContextCard(data) {
        if (!this.pageTitle || !this.pageMeta) return;

        this.pageTitle.textContent = data.title || '未知页面';

        // 渲染站点 Favicon
        if (this.pageFavicon) {
            this.pageFavicon.innerHTML = '';
            if (data.favIconUrl && /^https?:|^data:image\//i.test(data.favIconUrl)) {
                const img = document.createElement('img');
                img.src = data.favIconUrl;
                img.alt = '';
                img.className = 'favicon-img';
                img.onerror = () => {
                    this.pageFavicon.innerHTML = this.getDefaultPageSvg();
                };
                this.pageFavicon.appendChild(img);
            } else {
                this.pageFavicon.innerHTML = this.getDefaultPageSvg();
            }
        }

        if (data.restricted) {
            this.pageMeta.textContent = data.restrictionReason || '受限页面，可直接自由对话';
            this.pageContextCard?.classList.add('restricted');
        } else {
            this.pageContextCard?.classList.remove('restricted');
            const host = this.getPageHostName();
            const len = data.originalLength || data.content?.length || 0;
            const lenLabel = len >= 1000 ? `${(len / 1000).toFixed(1)}k 字` : `${len} 字`;
            const extra = data.truncated ? '（已智能截取）' : '';
            this.pageMeta.textContent = `${host} · 已提取约 ${lenLabel}${extra}`;
        }
    },

    getDefaultPageSvg() {
        return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path>
            <polyline points="13 2 13 9 20 9"></polyline>
        </svg>`;
    },

    // ===== 右键菜单动作处理 =====

    async consumePendingContextAction() {
        try {
            const res = await Storage.getFromArea('local', { pendingContextAction: null });
            const payload = res?.pendingContextAction;
            if (!payload) return;

            await Storage.removeFromArea('local', ['pendingContextAction']);
            // 仅处理 15 秒内的新鲜动作
            if (Date.now() - (payload.timestamp || 0) < 15000) {
                await this.handleContextMenuAction(payload);
            }
        } catch {
            // ignore
        }
    },

    async handleContextMenuAction(payload) {
        if (!payload || this.isLoading) return;
        try {
            await Storage.removeFromArea('local', ['pendingContextAction']);
        } catch {
            // ignore
        }

        await this.loadPageInfo({ forceExtract: true });
        const page = this.pageContent;
        if (!page || this.pageLoading || (payload.pageUrl &&
            Storage.normalizeUrlForHistory(payload.pageUrl) !== this.currentNormalizedUrl)) return;
        if (payload.selectionText && this.pageContent) {
            this.pageContent.selectedText = payload.selectionText;
        }

        const prompts = await Storage.getPrompts();
        if (page !== this.pageContent || this.pageLoading) return;
        let targetPrompt = prompts.find(p => p.id === payload.promptId);

        if (!targetPrompt) {
            targetPrompt = Storage.defaults.prompts.find(p => p.id === payload.promptId);
        }

        if (payload.kind === 'selection' && payload.selectionText) {
            const actionName = payload.promptId === 'default-translation' ? '翻译选中内容' : '解读选中内容';
            const instruction = payload.promptId === 'default-translation'
                ? `请自然准确地翻译以下选中内容（中译英或外译中），直接输出译文：\n\n${payload.selectionText}`
                : `请结合当前网页背景，用通俗清晰的简体中文解读以下选中内容：\n\n${payload.selectionText}`;

            await this.sendMessage(instruction, {
                isCollapsed: payload.selectionText.length > 160,
                actionLabel: actionName,
                skipAutoPageContext: false
            });
            return;
        }

        if (targetPrompt) {
            await this.sendWithPrompt(targetPrompt, this.pageContent);
        }
    },

    // ===== 历史记录 =====

    resetConversation() {
        this.abortActiveRequest('对话已切换');
        this.pendingHistory = null;
        this.messages = [];
        this.renderMessages();
    },

    async loadHistory() {
        this.resetConversation();
        if (!this.currentNormalizedUrl) return;
        const read = Storage.getChatHistoryByUrl(this.currentNormalizedUrl);
        this.pendingHistory = read;
        const messages = await read;
        if (this.pendingHistory !== read) return;
        this.pendingHistory = null;
        this.messages = messages;
        this.renderMessages();
    },

    async saveHistory() {
        if (this.currentNormalizedUrl) {
            try {
                await Storage.saveChatHistoryByUrl(this.currentNormalizedUrl, this.messages);
            } catch (err) {
                console.warn('[WebFly] 保存对话历史失败:', err);
            }
        }
    },

    // ===== 发送消息与流式处理 =====

    buildSystemContextMessage() {
        if (!this.includePageContext || !this.pageContent || this.pageContent.restricted || !this.pageContent.content) {
            return null;
        }

        const pageText = this.pageContent.content.slice(0, this.contextMaxChars);
        const parts = [
            '你是 WebFly，一个集成在 Chrome 侧边栏中的高效 AI 网页阅读与问答助手。',
            '请基于下面提供的当前网页上下文准确回答用户问题；若用户询问与网页无关的问题，也可直接友好作答。默认使用简体中文，格式清晰简洁。',
            `网页标题：${this.pageContent.title || '未知'}`,
            `网页链接：${this.pageContent.url || ''}`
        ];

        if (this.pageContent.description) {
            parts.push(`网页摘要：${this.pageContent.description}`);
        }
        parts.push(`网页正文：\n${pageText}`);

        return {
            role: 'system',
            content: parts.join('\n')
        };
    },

    async sendMessage(content = null, meta = {}) {
        const text = (content ?? this.userInput.value).trim();
        if (!text || this.isLoading) return;
        if (this.pageLoading) {
            this.showToast('正在切换页面，请稍后发送');
            return;
        }

        // 检查提供商配置
        if (!this.currentProvider) {
            this.showToast('请先配置模型提供商和 API Key', 'error');
            window.App?.openSettings?.('providers');
            return;
        }

        if (content === null) {
            this.userInput.value = '';
            this.userInput.style.height = 'auto';
        }
        const isCollapsed = Boolean(meta.isCollapsed);
        const actionLabel = meta.actionLabel || '';

        // 添加用户消息
        this.addMessage('user', text, {
            isCollapsed,
            actionLabel,
            embeddedPageContent: Boolean(meta.embeddedPageContent)
        });

        await this.runAssistantCompletion({
            skipAutoPageContext: Boolean(meta.skipAutoPageContext)
        });
    },

    async runAssistantCompletion(options = {}) {
        if (this.isLoading) return;

        this.setLoading(true);

        const modelName = this.currentProvider?.model || '';
        const assistantMessageId = this.addMessage('assistant', '', {
            isStreaming: true,
            model: modelName
        });

        // 构建发送给 API 的消息列表
        const apiMessages = [];
        const hasEmbeddedContent = this.messages.some(m => m.embeddedPageContent);
        if (!options.skipAutoPageContext && !hasEmbeddedContent) {
            const sysMsg = this.buildSystemContextMessage();
            if (sysMsg) {
                apiMessages.push(sysMsg);
            }
        }

        this.messages
            .filter(m => m.role === 'user' || m.role === 'assistant')
            .filter(m => !m.isError)
            .forEach(m => {
                apiMessages.push({ role: m.role, content: m.content });
            });

        const requestId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const startedAt = Date.now();
        const requestState = {
            id: requestId,
            controller: new AbortController(),
            abortReason: '',
            userStopped: false,
            assistantMessageId,
            fullContent: '',
            fullReasoning: '',
            thinkingStartedAt: null,
            thinkingDurationMs: 0
        };
        this.activeRequest = requestState;

        // 空闲超时机制：首字最长等待 90s，流式输出中连续 45s 无新块才超时（不再误杀长回答）
        let idleTimer = null;
        const resetIdleTimeout = (ms, reason) => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                requestState.abortReason = reason;
                requestState.controller.abort();
            }, ms);
        };
        resetIdleTimeout(90000, '等待模型首字响应超时（90秒），请检查网络或 API 配置');

        let isSettled = false;
        const finishRequest = (handler) => {
            if (isSettled) return;
            isSettled = true;
            if (idleTimer) clearTimeout(idleTimer);
            if (this.activeRequest !== requestState) return;
            if (this.pendingRenderFrame) {
                cancelAnimationFrame(this.pendingRenderFrame);
                this.pendingRenderFrame = null;
            }
            this.activeRequest = null;
            handler();
        };

        const scheduleRender = () => {
            if (this.pendingRenderFrame) return;
            this.pendingRenderFrame = requestAnimationFrame(() => {
                this.pendingRenderFrame = null;
                this.updateStreamingMessage(assistantMessageId, {
                    content: requestState.fullContent,
                    reasoning: requestState.fullReasoning,
                    isThinking: Boolean(requestState.fullReasoning && !requestState.fullContent),
                    thinkingDurationMs: requestState.thinkingDurationMs
                });
            });
        };

        const thinkingMode = API.supportsThinkingToggle(this.currentProvider)
            ? this.getEffectiveThinkingMode()
            : this.currentProvider.thinkingMode;

        await API.streamChat(
            this.currentProvider,
            apiMessages,
            // onChunk
            (chunk) => {
                if (isSettled || this.activeRequest?.id !== requestId) return;

                resetIdleTimeout(45000, '流式响应中断（45秒无新数据），请重试');

                if (chunk.reasoning) {
                    if (!requestState.thinkingStartedAt) {
                        requestState.thinkingStartedAt = Date.now();
                    }
                    requestState.fullReasoning += chunk.reasoning;
                    requestState.thinkingDurationMs = Date.now() - requestState.thinkingStartedAt;
                }

                if (chunk.content) {
                    if (requestState.thinkingStartedAt && !requestState.fullContent) {
                        requestState.thinkingDurationMs = Date.now() - requestState.thinkingStartedAt;
                    }
                    requestState.fullContent += chunk.content;
                }

                scheduleRender();
            },
            // onComplete
            (result) => {
                finishRequest(() => {
                    const finalContent = result.content || requestState.fullContent;
                    const finalReasoning = result.reasoning || requestState.fullReasoning;
                    const elapsedMs = Date.now() - startedAt;

                    this.finalizeMessage(assistantMessageId, {
                        content: finalContent,
                        reasoning: finalReasoning,
                        thinkingDurationMs: requestState.thinkingDurationMs,
                        model: modelName,
                        elapsedMs
                    });
                    this.setLoading(false);
                    this.saveHistory();
                });
            },
            // onError
            (error) => {
                finishRequest(() => {
                    const aborted = requestState.controller.signal.aborted || error?.name === 'AbortError';

                    // 如果是用户主动点击“停止”且已经生成了一部分内容，保留已生成内容！
                    if (aborted && requestState.userStopped && (requestState.fullContent || requestState.fullReasoning)) {
                        const stoppedContent = requestState.fullContent
                            ? `${requestState.fullContent}\n\n*(已停止生成)*`
                            : '*(已在思考阶段停止生成)*';
                        this.finalizeMessage(assistantMessageId, {
                            content: stoppedContent,
                            reasoning: requestState.fullReasoning,
                            thinkingDurationMs: requestState.thinkingDurationMs,
                            model: modelName,
                            elapsedMs: Date.now() - startedAt
                        });
                        this.setLoading(false);
                        this.saveHistory();
                        return;
                    }

                    const errorText = aborted
                        ? (requestState.abortReason || '已取消请求')
                        : (error?.message || '未知错误');

                    this.renderErrorMessage(assistantMessageId, errorText);
                    this.setLoading(false);
                });
            },
            {
                signal: requestState.controller.signal,
                thinkingMode
            }
        );
    },

    stopGeneration() {
        if (!this.activeRequest) return;
        this.activeRequest.userStopped = true;
        this.activeRequest.abortReason = '已停止生成';
        this.activeRequest.controller.abort();
    },

    abortActiveRequest(reason = '') {
        if (!this.activeRequest) return;
        const previous = this.activeRequest;
        this.activeRequest = null;
        if (this.pendingRenderFrame) {
            cancelAnimationFrame(this.pendingRenderFrame);
            this.pendingRenderFrame = null;
        }
        previous.abortReason = reason;
        previous.controller.abort();
        this.setLoading(false);
    },

    // 从指定助手消息重新生成（若未指定则重新生成最后一条）
    async regenerateFromMessage(targetMessageId = null) {
        if (this.isLoading || this.pageLoading) return;
        if (this.messages.length === 0) return;

        if (targetMessageId) {
            const idx = this.messages.findIndex(m => m.id === targetMessageId);
            if (idx !== -1) {
                const removed = this.messages.splice(idx);
                removed.forEach(m => document.getElementById(`msg-${m.id}`)?.remove());
            }
        } else {
            const lastMsg = this.messages[this.messages.length - 1];
            if (lastMsg && lastMsg.role === 'assistant') {
                this.messages.pop();
                document.getElementById(`msg-${lastMsg.id}`)?.remove();
            } else {
                const lastErrorEl = this.messagesContainer.querySelector('.message.assistant.is-error:last-of-type');
                lastErrorEl?.remove();
            }
        }

        if (this.messages.length === 0) return;
        await this.runAssistantCompletion();
    },

    // 获取当前页面最新选中文本
    async fetchFreshSelectedText() {
        try {
            const res = await chrome.runtime.sendMessage({ type: 'GET_SELECTED_TEXT' });
            return res?.success ? (res.data || '') : '';
        } catch {
            return '';
        }
    },

    // 执行快捷 Prompt
    async sendWithPrompt(prompt, pageContent = null) {
        if (this.isLoading) return;

        if (!this.currentProvider) {
            this.showToast('请先配置模型提供商和 API Key', 'error');
            window.App?.openSettings?.('providers');
            return;
        }

        if (!pageContent) {
            pageContent = this.pageContent;
        }
        if (!pageContent) {
            await this.loadPageInfo({ forceExtract: true });
            pageContent = this.pageContent;
        }

        const freshSelection = await this.fetchFreshSelectedText();
        if (pageContent !== this.pageContent || this.pageLoading) return;
        const selectedText = freshSelection || pageContent?.selectedText || '';
        const rawPageText = pageContent?.content || '';
        const pageText = rawPageText
            ? rawPageText.slice(0, this.contextMaxChars)
            : '(当前页面未能提取到正文内容)';

        const hasContentVar = /\{\{content\}\}/.test(prompt.content);
        const hasSelectionVar = /\{\{selection\}\}/.test(prompt.content);

        if (hasContentVar && !rawPageText && !(hasSelectionVar && selectedText)) {
            this.showToast(pageContent?.restrictionReason || '当前页面无可提取正文，请切换普通网页或在输入框直接提问', 'error');
            return;
        }

        // 使用回调 replacer 避免页面正文中包含 $& / $$ / $' 导致模板替换损坏
        const content = prompt.content
            .replace(/\{\{content\}\}/g, () => pageText)
            .replace(/\{\{selection\}\}/g, () => selectedText || '(未选中特定文本)')
            .replace(/\{\{title\}\}/g, () => pageContent?.title || '')
            .replace(/\{\{url\}\}/g, () => pageContent?.url || '');

        const actionLabel = prompt.icon ? `${prompt.icon} ${prompt.name}` : prompt.name;

        await this.sendMessage(content, {
            isCollapsed: true,
            actionLabel,
            embeddedPageContent: hasContentVar,
            skipAutoPageContext: hasContentVar
        });
    },

    // ===== 消息渲染 =====

    addMessage(role, content, options = {}) {
        const uniqueId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${role}`;
        const message = {
            id: uniqueId,
            role,
            content,
            reasoning: options.reasoning || '',
            thinkingDurationMs: options.thinkingDurationMs || 0,
            model: options.model || '',
            timestamp: Date.now(),
            isCollapsed: Boolean(options.isCollapsed),
            actionLabel: options.actionLabel || '',
            embeddedPageContent: Boolean(options.embeddedPageContent),
            pageTitle: this.pageContent?.title || '',
            pageUrl: this.pageContent?.url || ''
        };

        if (role === 'user') {
            this.messages.push(message);
        }

        const welcomeMessage = this.messagesContainer.querySelector('.welcome-message');
        if (welcomeMessage) {
            welcomeMessage.remove();
        }

        const messageEl = this.createMessageElement(message, Boolean(options.isStreaming));
        this.messagesContainer.appendChild(messageEl);
        this.scrollToBottom(true);

        return message.id;
    },

    createMessageElement(msg, isStreaming = false) {
        const messageEl = document.createElement('div');
        messageEl.className = `message ${msg.role}`;
        messageEl.id = `msg-${msg.id}`;

        const contentEl = document.createElement('div');
        contentEl.className = 'message-content';

        if (isStreaming) {
            contentEl.innerHTML = '<div class="typing-indicator"><span></span><span></span><span></span></div>';
        } else if (msg.role === 'user' && msg.isCollapsed && msg.content.length > 100) {
            this.renderCollapsedUserCard(contentEl, msg);
        } else if (msg.role === 'assistant') {
            this.fillAssistantContent(contentEl, msg, false);
        } else {
            contentEl.innerHTML = this.escapeHtml(msg.content).replace(/\n/g, '<br>');
        }

        messageEl.appendChild(contentEl);

        if (msg.role === 'assistant' && !isStreaming) {
            messageEl.appendChild(this.createAssistantFooter(msg));
        }

        return messageEl;
    },

    fillAssistantContent(contentEl, data, isThinking = false) {
        contentEl.innerHTML = '';

        if (data.reasoning) {
            const details = document.createElement('details');
            details.className = 'thinking-block';
            if (isThinking) {
                details.open = true;
            }

            const summary = document.createElement('summary');
            summary.className = 'thinking-summary';
            const sec = data.thinkingDurationMs ? ` (${(data.thinkingDurationMs / 1000).toFixed(1)}s)` : '';
            summary.textContent = isThinking ? `深度思考中…${sec}` : `已深度思考${sec}`;

            const body = document.createElement('div');
            body.className = 'thinking-body';
            body.textContent = data.reasoning;

            details.append(summary, body);
            contentEl.appendChild(details);
        }

        const answerEl = document.createElement('div');
        answerEl.className = 'answer-body';
        if (data.content) {
            answerEl.innerHTML = Markdown.renderMessage(data.content);
        } else if (isThinking) {
            answerEl.innerHTML = '<div class="typing-indicator subtle"><span></span><span></span><span></span></div>';
        }

        contentEl.appendChild(answerEl);
    },

    updateStreamingMessage(messageId, data) {
        const messageEl = document.getElementById(`msg-${messageId}`);
        if (!messageEl) return;

        const contentEl = messageEl.querySelector('.message-content');
        if (!contentEl) return;

        const shouldScroll = this.isNearBottom();
        this.fillAssistantContent(contentEl, data, data.isThinking);
        if (shouldScroll) {
            this.scrollToBottom();
        }
    },

    finalizeMessage(messageId, data) {
        const msgObj = {
            id: messageId,
            role: 'assistant',
            content: data.content || '',
            reasoning: data.reasoning || '',
            thinkingDurationMs: data.thinkingDurationMs || 0,
            model: data.model || '',
            elapsedMs: data.elapsedMs || 0,
            timestamp: Date.now()
        };

        const messageEl = document.getElementById(`msg-${messageId}`);
        if (messageEl) {
            const contentEl = messageEl.querySelector('.message-content');
            if (contentEl) {
                this.fillAssistantContent(contentEl, msgObj, false);
                const answerEl = contentEl.querySelector('.answer-body') || contentEl;
                Markdown.renderMermaidInElement(answerEl);
            }

            const oldFooter = messageEl.querySelector('.message-footer');
            oldFooter?.remove();
            messageEl.appendChild(this.createAssistantFooter(msgObj));
        }

        this.messages.push(msgObj);
        this.scrollToBottom();
    },

    renderErrorMessage(messageId, errorText) {
        const messageEl = document.getElementById(`msg-${messageId}`);
        if (!messageEl) return;

        messageEl.classList.add('is-error');
        const contentEl = messageEl.querySelector('.message-content');
        if (contentEl) {
            contentEl.innerHTML = '';

            const box = document.createElement('div');
            box.className = 'error-message-box';

            const textEl = document.createElement('div');
            textEl.className = 'error-message-text';
            textEl.textContent = `❌ ${errorText}`;

            const actions = document.createElement('div');
            actions.className = 'error-message-actions';

            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'msg-action-btn primary';
            retryBtn.textContent = '重试';
            retryBtn.addEventListener('click', () => {
                messageEl.remove();
                this.runAssistantCompletion();
            });

            const configBtn = document.createElement('button');
            configBtn.type = 'button';
            configBtn.className = 'msg-action-btn';
            configBtn.textContent = '检查模型配置';
            configBtn.addEventListener('click', () => {
                window.App?.openSettings?.('providers');
            });

            actions.append(retryBtn, configBtn);
            box.append(textEl, actions);
            contentEl.appendChild(box);
        }

        this.scrollToBottom(true);
    },

    createAssistantFooter(msg) {
        const footer = document.createElement('div');
        footer.className = 'message-footer';

        const meta = document.createElement('span');
        meta.className = 'message-meta-tag';
        meta.textContent = msg.model || '';

        const actions = document.createElement('div');
        actions.className = 'message-footer-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-action-btn';
        copyBtn.title = '复制 Markdown 内容';
        copyBtn.textContent = '复制';
        copyBtn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(msg.content || '');
                copyBtn.textContent = '已复制';
                setTimeout(() => { copyBtn.textContent = '复制'; }, 1800);
            } catch {
                this.showToast('复制失败', 'error');
            }
        });

        const regenBtn = document.createElement('button');
        regenBtn.type = 'button';
        regenBtn.className = 'msg-action-btn';
        regenBtn.title = '重新生成回复';
        regenBtn.textContent = '重试';
        regenBtn.addEventListener('click', () => this.regenerateFromMessage(msg.id));

        actions.append(copyBtn, regenBtn);
        footer.append(meta, actions);
        return footer;
    },

    renderCollapsedUserCard(container, msg) {
        const title = msg.pageTitle || '当前页面';
        const url = msg.pageUrl || '';
        const shortUrl = url.length > 48 ? `${url.slice(0, 48)}…` : url;
        const badgeText = msg.actionLabel || '快捷操作';

        container.innerHTML = '';

        const card = document.createElement('div');
        card.className = 'message-link-card';

        const header = document.createElement('div');
        header.className = 'link-card-header';

        const badge = document.createElement('span');
        badge.className = 'link-action-badge';
        badge.textContent = badgeText;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'link-expand-btn';
        toggleBtn.textContent = '查看提示词';

        header.append(badge, toggleBtn);

        const info = document.createElement('div');
        info.className = 'link-info';

        const titleEl = document.createElement('div');
        titleEl.className = 'link-title';
        titleEl.textContent = title;

        const urlEl = document.createElement('div');
        urlEl.className = 'link-url';
        urlEl.textContent = shortUrl;

        info.append(titleEl, urlEl);

        const preview = document.createElement('pre');
        preview.className = 'link-prompt-preview hidden';
        preview.textContent = msg.content.length > 1500
            ? `${msg.content.slice(0, 1500)}\n...（共 ${msg.content.length} 字）`
            : msg.content;

        toggleBtn.addEventListener('click', () => {
            const expanded = !preview.classList.contains('hidden');
            preview.classList.toggle('hidden', expanded);
            toggleBtn.textContent = expanded ? '查看提示词' : '收起';
        });

        card.append(header, info, preview);
        container.appendChild(card);
    },

    renderMessages() {
        this.messagesContainer.innerHTML = '';

        if (this.messages.length === 0) {
            this.renderWelcomeMessage();
            return;
        }

        this.messages.forEach(msg => {
            const messageEl = this.createMessageElement(msg, false);
            this.messagesContainer.appendChild(messageEl);

            if (msg.role === 'assistant') {
                const answerEl = messageEl.querySelector('.answer-body') || messageEl.querySelector('.message-content');
                if (answerEl) {
                    Markdown.renderMermaidInElement(answerEl);
                }
            }
        });

        this.scrollToBottom(true);
    },

    renderWelcomeMessage() {
        const welcomeDiv = document.createElement('div');
        welcomeDiv.className = 'welcome-message';

        const welcomeIcon = document.createElement('img');
        welcomeIcon.className = 'welcome-icon';
        welcomeIcon.src = '../icons/icon128.png';
        welcomeIcon.alt = 'WebFly';

        const welcomeTitle = document.createElement('h3');
        welcomeTitle.textContent = 'WebFly AI 网页助手';

        const welcomeText = document.createElement('p');
        welcomeText.className = 'welcome-subtitle';

        if (!this.currentProvider) {
            welcomeText.textContent = '请先配置 DeepSeek 或通义千问 API Key 开始使用';
            const setupBtn = document.createElement('button');
            setupBtn.type = 'button';
            setupBtn.className = 'btn-primary welcome-cta';
            setupBtn.textContent = '立即配置模型';
            setupBtn.addEventListener('click', () => {
                window.App?.openSettings?.('providers');
            });
            welcomeDiv.append(welcomeIcon, welcomeTitle, welcomeText, setupBtn);
        } else {
            welcomeText.textContent = '直接提问当前网页内容，或点击下方快捷操作一键总结、翻译与画图';
            const tip = document.createElement('div');
            tip.className = 'welcome-tip';
            tip.textContent = '提示：在网页上划选文字后右键也可直接调用 WebFly';
            welcomeDiv.append(welcomeIcon, welcomeTitle, welcomeText, tip);
        }

        this.messagesContainer.appendChild(welcomeDiv);
    },

    async clearChat() {
        this.resetConversation();

        if (this.currentNormalizedUrl) {
            await Storage.clearChatHistoryByUrl(this.currentNormalizedUrl);
        }
        this.showToast('已清空当前页面对话');
    },

    setLoading(loading) {
        this.isLoading = loading;
        this.userInput.disabled = loading;
        if (window.QuickActions) {
            QuickActions.setDisabled(loading);
        }

        if (this.sendBtn) {
            if (loading) {
                this.sendBtn.classList.add('is-stop');
                this.sendBtn.title = '停止生成';
                this.sendBtn.innerHTML = `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="6" width="12" height="12" rx="2"></rect>
                    </svg>
                `;
            } else {
                this.sendBtn.classList.remove('is-stop');
                this.sendBtn.title = '发送消息';
                this.sendBtn.innerHTML = `
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                        <line x1="22" y1="2" x2="11" y2="13"></line>
                        <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                    </svg>
                `;
            }
        }
    },

    isNearBottom() {
        if (!this.messagesContainer) return true;
        const { scrollTop, scrollHeight, clientHeight } = this.messagesContainer;
        return scrollHeight - (scrollTop + clientHeight) < 80;
    },

    scrollToBottom(force = false) {
        if (!this.messagesContainer) return;
        if (!force && !this.isNearBottom()) return;
        requestAnimationFrame(() => {
            this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
        });
    },

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text ?? '';
        return div.innerHTML;
    },

    showToast(message, type = 'info') {
        if (window.App?.showToast) {
            window.App.showToast(message, type);
        }
    },

    // ===== 顶部页面工具操作 =====

    async copyPageContent() {
        if (!this.pageContent) {
            await this.loadPageInfo({ forceExtract: true });
        }
        if (!this.pageContent || this.pageContent.restricted || !this.pageContent.content) {
            this.showCopyFeedback(this.copyPageBtn, false);
            this.showToast('当前页面没有可复制的正文', 'error');
            return;
        }

        const content = `页面标题：${this.pageContent.title || '未知'}\n页面链接：${this.pageContent.url || '未知'}\n\n${this.pageContent.content}`;
        try {
            await navigator.clipboard.writeText(content);
            this.showCopyFeedback(this.copyPageBtn, true);
            this.showToast('已复制提取的页面正文');
        } catch {
            this.showCopyFeedback(this.copyPageBtn, false);
        }
    },

    async copyPageTitleAndUrl() {
        if (!this.pageContent) {
            await this.loadPageInfo();
        }
        if (!this.pageContent?.url) {
            this.showCopyFeedback(this.copyLinkBtn, false);
            return;
        }

        const content = `${this.pageContent.title || '未知页面'}\n${this.pageContent.url}`;
        try {
            await navigator.clipboard.writeText(content);
            this.showCopyFeedback(this.copyLinkBtn, true);
            this.showToast('已复制标题和链接');
        } catch {
            this.showCopyFeedback(this.copyLinkBtn, false);
        }
    },

    async copyPageMarkdownLink() {
        if (!this.pageContent) {
            await this.loadPageInfo();
        }
        if (!this.pageContent?.url) {
            this.showCopyFeedback(this.copyMarkdownLinkBtn, false);
            return;
        }

        const title = this.escapeMarkdownLinkText(this.pageContent.title || '未知页面');
        const content = `[${title}](<${this.pageContent.url}>)`;
        try {
            await navigator.clipboard.writeText(content);
            this.showCopyFeedback(this.copyMarkdownLinkBtn, true);
            this.showToast('已复制 Markdown 链接');
        } catch {
            this.showCopyFeedback(this.copyMarkdownLinkBtn, false);
        }
    },

    async downloadPageIcon() {
        if (!this.pageContent) {
            await this.loadPageInfo();
        }

        const iconUrl = this.getPageIconUrl();
        if (!iconUrl || !this.downloadIconBtn) {
            this.showDownloadFeedback(this.downloadIconBtn, false);
            this.showToast('无法获取该页面图标', 'error');
            return;
        }

        try {
            const response = await fetch(iconUrl);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const blob = await response.blob();
            const downloadUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = downloadUrl;
            link.download = this.buildIconFileName(iconUrl, blob.type);
            link.click();

            setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
            this.showDownloadFeedback(this.downloadIconBtn, true);
            this.showToast('站点图标已开始下载');
        } catch {
            this.showDownloadFeedback(this.downloadIconBtn, false);
            this.showToast('图标下载失败', 'error');
        }
    },

    getPageIconUrl() {
        if (this.pageContent?.favIconUrl) {
            return this.pageContent.favIconUrl;
        }
        if (!this.pageContent?.url) return '';
        try {
            return new URL('/favicon.ico', this.pageContent.url).toString();
        } catch {
            return '';
        }
    },

    buildIconFileName(iconUrl, mimeType = '') {
        const host = this.getPageHostName();
        const extension = this.getIconExtension(iconUrl, mimeType);
        return `icon-${host}.${extension}`;
    },

    getPageHostName() {
        if (!this.pageContent?.url) return 'current-tab';
        try {
            return new URL(this.pageContent.url).hostname.replace(/^www\./, '') || 'current-tab';
        } catch {
            return 'current-tab';
        }
    },

    getIconExtension(iconUrl, mimeType = '') {
        const mimeToExtensionMap = {
            'image/png': 'png',
            'image/jpeg': 'jpg',
            'image/jpg': 'jpg',
            'image/webp': 'webp',
            'image/gif': 'gif',
            'image/svg+xml': 'svg',
            'image/x-icon': 'ico',
            'image/vnd.microsoft.icon': 'ico'
        };
        if (mimeToExtensionMap[mimeType]) return mimeToExtensionMap[mimeType];
        try {
            const pathname = new URL(iconUrl).pathname;
            const match = pathname.match(/\.([a-z0-9]+)$/i);
            if (match) return match[1].toLowerCase();
        } catch {
            // ignore
        }
        return 'ico';
    },

    escapeMarkdownLinkText(text) {
        return text.replace(/([\\[\]])/g, '\\$1');
    },

    showCopyFeedback(button, success) {
        this.showButtonFeedback(button, success, '已复制', '复制失败');
    },

    showDownloadFeedback(button, success) {
        this.showButtonFeedback(button, success, '已下载', '下载失败');
    },

    showButtonFeedback(button, success, successTitle, errorTitle) {
        if (!button) return;
        const originalHTML = button.dataset.origHtml || button.innerHTML;
        const originalTitle = button.dataset.origTitle || button.title;
        button.dataset.origHtml = originalHTML;
        button.dataset.origTitle = originalTitle;

        if (button._feedbackTimer) {
            clearTimeout(button._feedbackTimer);
        }

        if (success) {
            button.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
            button.title = successTitle;
            button.style.color = '#10b981';
        } else {
            button.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
            button.title = errorTitle;
            button.style.color = '#ef4444';
        }

        button._feedbackTimer = setTimeout(() => {
            button.innerHTML = originalHTML;
            button.title = originalTitle;
            button.style.color = '';
        }, 1800);
    }
};

window.Chat = Chat;
