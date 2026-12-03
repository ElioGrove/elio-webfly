// WebFly Main Application
// 主应用入口：主题、设置面板、模型配置（测试连接/拉取模型）、快捷操作与 Toast

const App = {
    editingProviderId: null,
    editingPromptId: null,
    fetchedModelsCache: [],

    async init() {
        await this.initTheme();
        this.initSettings();
        this.initMermaidModal();
        this.initGlobalShortcuts();

        try {
            await Chat.init();
            await QuickActions.init();
        } catch (error) {
            console.error('[WebFly] 组件初始化失败:', error);
        }
    },

    // ===== 主题管理 =====

    async initTheme() {
        const theme = await Storage.getTheme();
        this.applyTheme(theme);

        if (window.matchMedia) {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            mq.addEventListener?.('change', async () => {
                const currentTheme = await Storage.getTheme();
                if (currentTheme === 'auto') {
                    this.applyTheme('auto');
                }
            });
        }
    },

    applyTheme(theme = 'auto') {
        const root = document.documentElement;
        if (theme === 'light' || theme === 'dark') {
            root.setAttribute('data-theme', theme);
        } else {
            root.removeAttribute('data-theme');
        }

        const isDark = theme === 'dark'
            || (theme === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);

        if (window.Markdown?.setTheme) {
            Markdown.setTheme(Boolean(isDark));
        }
    },

    // ===== Toast 通知 =====

    showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        if (!container || !message) return;

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        container.appendChild(toast);

        requestAnimationFrame(() => toast.classList.add('show'));

        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 220);
        }, 2400);
    },

    // ===== 全局快捷键 =====

    initGlobalShortcuts() {
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;

            const mermaidModal = document.getElementById('mermaid-modal');
            if (mermaidModal && !mermaidModal.classList.contains('hidden')) {
                mermaidModal.classList.add('hidden');
                return;
            }

            const providerModal = document.getElementById('provider-modal');
            if (providerModal && !providerModal.classList.contains('hidden')) {
                providerModal.classList.add('hidden');
                this.editingProviderId = null;
                return;
            }

            const promptModal = document.getElementById('prompt-modal');
            if (promptModal && !promptModal.classList.contains('hidden')) {
                promptModal.classList.add('hidden');
                this.editingPromptId = null;
                return;
            }

            const settingsPanel = document.getElementById('settings-panel');
            if (settingsPanel && !settingsPanel.classList.contains('hidden')) {
                this.closeSettings();
            }
        });
    },

    // ===== Mermaid 放大弹窗 =====

    initMermaidModal() {
        const modal = document.getElementById('mermaid-modal');
        const closeBtn = document.getElementById('close-mermaid-modal');
        if (!modal) return;

        const close = () => modal.classList.add('hidden');
        closeBtn?.addEventListener('click', close);
        modal.querySelector('.modal-overlay')?.addEventListener('click', close);
    },

    // ===== 设置面板 =====

    initSettings() {
        const settingsBtn = document.getElementById('settings-btn');
        const backBtn = document.getElementById('back-btn');
        const tabBtns = document.querySelectorAll('.tab-btn');

        settingsBtn?.addEventListener('click', () => this.openSettings('providers'));
        backBtn?.addEventListener('click', () => this.closeSettings());

        tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                this.switchSettingsTab(btn.dataset.tab);
            });
        });

        // 隐私说明折叠展示
        const privacyLink = document.getElementById('privacy-link');
        const privacyDetails = document.getElementById('privacy-details');
        privacyLink?.addEventListener('click', (e) => {
            e.preventDefault();
            privacyDetails?.classList.toggle('hidden');
        });

        this.initProviderModal();
        this.initPromptModal();
        this.initPreferencesTab();
    },

    switchSettingsTab(tabId) {
        const tabBtns = document.querySelectorAll('.tab-btn');
        tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));

        document.querySelectorAll('.tab-content').forEach(content => {
            content.classList.toggle('active', content.id === `tab-${tabId}`);
        });
    },

    async openSettings(defaultTab = 'providers') {
        const settingsPanel = document.getElementById('settings-panel');
        if (!settingsPanel) return;
        this.switchSettingsTab(defaultTab);
        settingsPanel.classList.remove('hidden');
        await this.loadSettingsData();
    },

    async closeSettings() {
        const settingsPanel = document.getElementById('settings-panel');
        settingsPanel?.classList.add('hidden');
        await Chat.refreshProvider();
        await QuickActions.refresh();
    },

    async loadSettingsData() {
        await Promise.all([
            this.renderProviders(),
            this.renderPrompts(),
            this.loadPreferences()
        ]);
    },

    // ===== 偏好设置 =====

    initPreferencesTab() {
        const themeSelect = document.getElementById('theme-select');
        const contextMaxSelect = document.getElementById('context-max-chars');
        const clearAllHistoryBtn = document.getElementById('clear-all-history-btn');

        themeSelect?.addEventListener('change', async () => {
            const theme = themeSelect.value;
            await Storage.setTheme(theme);
            this.applyTheme(theme);
            this.showToast('主题已更新');
        });

        contextMaxSelect?.addEventListener('change', async () => {
            const maxChars = Number(contextMaxSelect.value);
            await Storage.setContextMaxChars(maxChars);
            this.showToast('页面正文上限已保存');
        });

        clearAllHistoryBtn?.addEventListener('click', async () => {
            if (!confirm('确定要清空所有网页的本地对话历史吗？此操作不可撤销。')) {
                return;
            }
            await Storage.clearAllChatHistory();
            if (window.Chat) {
                Chat.messages = [];
                Chat.renderMessages();
            }
            this.showToast('已清空全部本地对话历史');
        });
    },

    async loadPreferences() {
        const [theme, contextMaxChars] = await Promise.all([
            Storage.getTheme(),
            Storage.getContextMaxChars()
        ]);

        const themeSelect = document.getElementById('theme-select');
        if (themeSelect) themeSelect.value = theme;

        const contextMaxSelect = document.getElementById('context-max-chars');
        if (contextMaxSelect) contextMaxSelect.value = String(contextMaxChars);
    },

    // ===== 提供商管理 =====

    async renderProviders() {
        const providers = await Storage.getProviders();
        const activeId = await Storage.get('activeProviderId');
        const container = document.getElementById('providers-list');
        if (!container) return;

        container.innerHTML = '';

        if (providers.length === 0) {
            const emptyBox = document.createElement('div');
            emptyBox.className = 'empty-providers-box';
            emptyBox.innerHTML = `
                <p class="empty-title">还没有配置 AI 模型</p>
                <p class="empty-desc">推荐快速添加你常用的 DeepSeek 或通义千问 API：</p>
                <div class="quick-preset-row">
                    <button type="button" class="btn-secondary btn-sm" data-preset="deepseek">🔮 配置 DeepSeek</button>
                    <button type="button" class="btn-secondary btn-sm" data-preset="qwen">🌟 配置通义千问</button>
                </div>
            `;
            emptyBox.querySelectorAll('[data-preset]').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.openProviderModal(null, btn.dataset.preset);
                });
            });
            container.appendChild(emptyBox);
        } else {
            providers.forEach(provider => {
                const isActive = provider.id === activeId || (!activeId && provider.id === providers[0].id);
                const item = this.createProviderItem(provider, isActive);

                item.addEventListener('click', async (e) => {
                    if (!e.target.closest('.icon-btn')) {
                        await Storage.setActiveProvider(provider.id);
                        await this.renderProviders();
                        this.showToast(`已启用 ${provider.name} (${provider.model})`);
                    }
                });

                item.querySelector('.edit-provider')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.openProviderModal(provider);
                });

                item.querySelector('.delete-provider')?.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (confirm(`确定要删除 "${provider.name}" 吗？`)) {
                        await Storage.deleteProvider(provider.id);
                        await this.renderProviders();
                        this.showToast('已删除模型配置');
                    }
                });

                container.appendChild(item);
            });
        }

        const addBtn = document.getElementById('add-provider-btn');
        if (addBtn) {
            addBtn.onclick = () => this.openProviderModal();
        }
    },

    getProviderIcon(type) {
        return API.presets[type]?.icon || '🤖';
    },

    initProviderModal() {
        const modal = document.getElementById('provider-modal');
        const closeBtn = document.getElementById('close-provider-modal');
        const cancelBtn = document.getElementById('cancel-provider');
        const saveBtn = document.getElementById('save-provider');
        const testBtn = document.getElementById('test-provider-btn');
        const fetchModelsBtn = document.getElementById('fetch-models-btn');
        const typeSelect = document.getElementById('provider-type');
        const toggleKeyBtn = document.getElementById('toggle-api-key-visibility');
        const apiKeyInput = document.getElementById('provider-api-key');

        const closeModal = () => {
            modal.classList.add('hidden');
            this.editingProviderId = null;
            this.fetchedModelsCache = [];
            this.setProviderStatus('', '');
        };

        closeBtn?.addEventListener('click', closeModal);
        cancelBtn?.addEventListener('click', closeModal);
        modal?.querySelector('.modal-overlay')?.addEventListener('click', closeModal);

        toggleKeyBtn?.addEventListener('click', () => {
            const isPassword = apiKeyInput.type === 'password';
            apiKeyInput.type = isPassword ? 'text' : 'password';
            toggleKeyBtn.textContent = isPassword ? '隐藏' : '显示';
        });

        typeSelect?.addEventListener('change', () => {
            this.applyProviderPresetToForm(typeSelect.value, true);
            this.setProviderStatus('', '');
        });

        // 拉取在线可用模型
        fetchModelsBtn?.addEventListener('click', async () => {
            const draft = this.collectProviderFormData();
            if (!draft.baseUrl || !draft.apiKey) {
                this.setProviderStatus('请先填写 API Base URL 和 API Key 再获取模型列表', 'error');
                return;
            }

            fetchModelsBtn.disabled = true;
            fetchModelsBtn.textContent = '获取中...';
            this.setProviderStatus('正在从接口获取可用模型列表...', 'info');

            try {
                const models = await API.getModels(draft);
                if (models.length === 0) {
                    this.setProviderStatus('接口未返回模型列表，可手动输入模型名称', 'error');
                } else {
                    this.fetchedModelsCache = models;
                    const presetModels = API.presets[draft.type]?.models || [];
                    // 优先把常用/推荐模型排在前面
                    const prioritized = Array.from(new Set([
                        ...presetModels.filter(m => models.includes(m)),
                        ...models.filter(m => /qwen3\.8|qwen3\.7|qwen3\.5|qwen-plus|deepseek|gpt-4|gpt-5|gemini/i.test(m)),
                        ...models
                    ])).slice(0, 16);

                    this.renderModelSuggestions(prioritized);
                    this.setProviderStatus(`成功获取到 ${models.length} 个模型，点击下方标签即可填入`, 'success');
                }
            } catch (error) {
                this.setProviderStatus(error?.message || '获取模型列表失败', 'error');
            } finally {
                fetchModelsBtn.disabled = false;
                fetchModelsBtn.textContent = '获取可用模型';
            }
        });

        // 测试连接
        testBtn?.addEventListener('click', async () => {
            const draft = this.collectProviderFormData();
            try {
                API.validateProvider(draft);
            } catch (err) {
                this.setProviderStatus(err.message, 'error');
                return;
            }

            testBtn.disabled = true;
            testBtn.textContent = '测试中...';
            this.setProviderStatus(`正在测试连接 ${draft.model} ...`, 'info');

            const result = await API.testConnection(draft);
            this.setProviderStatus(result.message, result.success ? 'success' : 'error');

            testBtn.disabled = false;
            testBtn.textContent = '测试连接';
        });

        // 保存配置
        saveBtn?.addEventListener('click', async () => {
            const draft = this.collectProviderFormData();

            try {
                API.validateProvider(draft);
            } catch (err) {
                this.setProviderStatus(err.message, 'error');
                return;
            }

            if (!draft.name) {
                draft.name = API.presets[draft.type]?.name || '自定义模型';
            }

            if (this.fetchedModelsCache.length > 0) {
                draft.models = this.fetchedModelsCache.slice(0, 20);
            }

            if (this.editingProviderId) {
                await Storage.updateProvider(this.editingProviderId, draft);
                this.showToast('模型配置已更新');
            } else {
                const created = await Storage.addProvider(draft);
                await Storage.setActiveProvider(created.id);
                this.showToast(`已添加并启用 ${created.name}`);
            }

            closeModal();
            await this.renderProviders();
        });
    },

    collectProviderFormData() {
        const type = document.getElementById('provider-type').value;
        const preset = API.presets[type] || {};
        const nameInput = document.getElementById('provider-custom-name').value.trim();
        const baseUrlInput = document.getElementById('provider-base-url').value.trim();
        const apiKeyInput = document.getElementById('provider-api-key').value.trim();
        const modelInput = document.getElementById('provider-model').value.trim();
        const thinkingMode = document.getElementById('provider-thinking-mode').value || 'auto';

        return {
            type,
            name: nameInput || preset.name || '自定义模型',
            baseUrl: API.normalizeBaseUrl(baseUrlInput || preset.baseUrl || ''),
            apiKey: apiKeyInput,
            model: modelInput || preset.defaultModel || '',
            thinkingMode
        };
    },

    setProviderStatus(message, type) {
        const statusEl = document.getElementById('provider-test-status');
        if (!statusEl) return;
        if (!message) {
            statusEl.className = 'status-banner hidden';
            statusEl.textContent = '';
            return;
        }
        statusEl.className = `status-banner ${type || 'info'}`;
        statusEl.textContent = message;
    },

    applyProviderPresetToForm(type, overwriteFields = false) {
        const preset = API.presets[type] || API.presets.custom;

        const hintEl = document.getElementById('provider-modal-hint');
        if (hintEl) hintEl.textContent = preset.hint || '';

        if (overwriteFields) {
            document.getElementById('provider-custom-name').value = type === 'custom' ? '' : (preset.name || '');
            document.getElementById('provider-base-url').value = preset.baseUrl || '';
            document.getElementById('provider-model').value = preset.defaultModel || '';
        }

        // 渲染 Base URL 区域快捷切换（例如 Qwen 北京/新加坡）
        const urlPresetsEl = document.getElementById('base-url-presets');
        if (urlPresetsEl) {
            urlPresetsEl.innerHTML = '';
            const alts = preset.alternateBaseUrls || [];
            if (alts.length > 0) {
                urlPresetsEl.classList.remove('hidden');
                alts.forEach(item => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'suggestion-chip';
                    chip.textContent = item.label;
                    chip.addEventListener('click', () => {
                        document.getElementById('provider-base-url').value = item.url;
                    });
                    urlPresetsEl.appendChild(chip);
                });
            } else {
                urlPresetsEl.classList.add('hidden');
            }
        }

        // 渲染思考模式选项（Qwen 与自定义接口可见）
        const thinkingGroup = document.getElementById('thinking-mode-group');
        if (thinkingGroup) {
            const showThinking = Boolean(preset.supportsThinkingToggle);
            thinkingGroup.classList.toggle('hidden', !showThinking);
        }

        // 渲染常用模型快捷标签
        this.renderModelSuggestions(preset.models || []);
    },

    renderModelSuggestions(models = []) {
        const container = document.getElementById('model-suggestions');
        const modelInput = document.getElementById('provider-model');
        if (!container || !modelInput) return;

        container.innerHTML = '';
        if (!models.length) {
            container.classList.add('hidden');
            return;
        }

        container.classList.remove('hidden');
        models.forEach(modelId => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'suggestion-chip';
            if (modelInput.value.trim() === modelId) {
                chip.classList.add('active');
            }
            chip.textContent = modelId;
            chip.addEventListener('click', () => {
                modelInput.value = modelId;
                container.querySelectorAll('.suggestion-chip').forEach(c => {
                    c.classList.toggle('active', c.textContent === modelId);
                });
            });
            container.appendChild(chip);
        });
    },

    openProviderModal(provider = null, presetType = 'deepseek') {
        const modal = document.getElementById('provider-modal');
        const title = document.getElementById('provider-modal-title');
        const apiKeyInput = document.getElementById('provider-api-key');
        const toggleKeyBtn = document.getElementById('toggle-api-key-visibility');

        apiKeyInput.type = 'password';
        if (toggleKeyBtn) toggleKeyBtn.textContent = '显示';
        this.fetchedModelsCache = [];
        this.setProviderStatus('', '');

        if (provider) {
            title.textContent = '编辑模型提供商';
            this.editingProviderId = provider.id;

            const type = API.presets[provider.type] ? provider.type : 'custom';
            document.getElementById('provider-type').value = type;
            document.getElementById('provider-custom-name').value = provider.name || '';
            document.getElementById('provider-base-url').value = provider.baseUrl || API.presets[type]?.baseUrl || '';
            apiKeyInput.value = provider.apiKey || '';
            document.getElementById('provider-model').value = provider.model || '';
            document.getElementById('provider-thinking-mode').value = provider.thinkingMode || 'auto';

            this.applyProviderPresetToForm(type, false);

            // 合并预设模型和已缓存模型
            const mergedModels = Array.from(new Set([
                ...(provider.models || []),
                ...(API.presets[type]?.models || [])
            ])).slice(0, 12);
            this.renderModelSuggestions(mergedModels);

            // 若用户仍残留旧版本的 deepseek-v3.2 或简写 qwen3.8，给出温馨提醒
            if (type === 'deepseek' && /^deepseek-v3/i.test(provider.model || '')) {
                this.setProviderStatus('提示：DeepSeek 官方 API 模型名现为 deepseek-chat 或 deepseek-reasoner，建议点击下方标签切换。', 'info');
            } else if (type === 'qwen' && /^qwen3\.\d+$/i.test((provider.model || '').trim())) {
                this.setProviderStatus('提示：通义千问模型 ID 通常需带版本后缀（如 qwen3.8-plus / qwen3.8-flash / qwen3.8-max），可点击下方标签或“获取可用模型”选择。', 'info');
            }
        } else {
            title.textContent = '添加模型提供商';
            this.editingProviderId = null;

            const type = API.presets[presetType] ? presetType : 'deepseek';
            document.getElementById('provider-type').value = type;
            apiKeyInput.value = '';
            document.getElementById('provider-thinking-mode').value = 'auto';
            this.applyProviderPresetToForm(type, true);
        }

        modal.classList.remove('hidden');
    },

    // ===== Prompt 管理 =====

    async renderPrompts() {
        const prompts = await Storage.getPrompts();
        const container = document.getElementById('prompts-list');
        if (!container) return;

        container.innerHTML = '';

        prompts.forEach(prompt => {
            const item = this.createPromptItem(prompt);
            item.addEventListener('click', () => this.openPromptModal(prompt));
            container.appendChild(item);
        });

        const addBtn = document.getElementById('add-prompt-btn');
        if (addBtn) {
            addBtn.onclick = () => this.openPromptModal();
        }

        const resetBtn = document.getElementById('reset-prompts-btn');
        if (resetBtn) {
            resetBtn.onclick = async () => {
                if (confirm('确定恢复为默认快捷操作吗？（会覆盖自定义快捷操作）')) {
                    await Storage.resetDefaultPrompts();
                    await this.renderPrompts();
                    this.showToast('已恢复默认快捷操作');
                }
            };
        }
    },

    initPromptModal() {
        const modal = document.getElementById('prompt-modal');
        const closeBtn = document.getElementById('close-prompt-modal');
        const cancelBtn = document.getElementById('cancel-prompt');
        const saveBtn = document.getElementById('save-prompt');
        const deleteBtn = document.getElementById('delete-prompt');
        const errorEl = document.getElementById('prompt-form-error');

        const setError = (msg) => {
            if (!errorEl) return;
            errorEl.textContent = msg || '';
            errorEl.classList.toggle('hidden', !msg);
        };

        const closeModal = () => {
            modal.classList.add('hidden');
            this.editingPromptId = null;
            setError('');
        };

        closeBtn?.addEventListener('click', closeModal);
        cancelBtn?.addEventListener('click', closeModal);
        modal?.querySelector('.modal-overlay')?.addEventListener('click', closeModal);

        saveBtn?.addEventListener('click', async () => {
            const prompt = {
                icon: document.getElementById('prompt-icon').value.trim(),
                name: document.getElementById('prompt-name').value.trim(),
                content: document.getElementById('prompt-content').value.trim()
            };

            if (!prompt.name) {
                setError('请输入快捷操作名称');
                return;
            }

            if (!prompt.content) {
                setError('请输入 Prompt 内容');
                return;
            }

            if (this.editingPromptId) {
                await Storage.updatePrompt(this.editingPromptId, prompt);
                this.showToast('快捷操作已更新');
            } else {
                await Storage.addPrompt(prompt);
                this.showToast('快捷操作已创建');
            }

            closeModal();
            await this.renderPrompts();
        });

        deleteBtn?.addEventListener('click', async () => {
            if (this.editingPromptId && confirm('确定要删除这个快捷操作吗？')) {
                await Storage.deletePrompt(this.editingPromptId);
                closeModal();
                await this.renderPrompts();
                this.showToast('已删除快捷操作');
            }
        });
    },

    openPromptModal(prompt = null) {
        const modal = document.getElementById('prompt-modal');
        const title = document.getElementById('prompt-modal-title');
        const deleteBtn = document.getElementById('delete-prompt');
        const errorEl = document.getElementById('prompt-form-error');
        errorEl?.classList.add('hidden');

        if (prompt) {
            title.textContent = '编辑快捷操作';
            this.editingPromptId = prompt.id;
            document.getElementById('prompt-icon').value = prompt.icon || '';
            document.getElementById('prompt-name').value = prompt.name || '';
            document.getElementById('prompt-content').value = prompt.content || '';
            deleteBtn.style.display = 'block';
        } else {
            title.textContent = '创建快捷操作';
            this.editingPromptId = null;
            document.getElementById('prompt-icon').value = '';
            document.getElementById('prompt-name').value = '';
            document.getElementById('prompt-content').value = '';
            deleteBtn.style.display = 'none';
        }

        modal.classList.remove('hidden');
    },

    // ===== 列表项构建 =====

    createProviderItem(provider, isActive) {
        const item = document.createElement('div');
        item.className = `provider-item ${isActive ? 'active' : ''}`;

        const icon = document.createElement('div');
        icon.className = 'provider-icon';
        icon.textContent = this.getProviderIcon(provider.type);

        const info = document.createElement('div');
        info.className = 'provider-info';

        const nameRow = document.createElement('div');
        nameRow.className = 'provider-name-row';

        const name = document.createElement('span');
        name.className = 'provider-name';
        name.textContent = provider.name || '';
        nameRow.appendChild(name);

        if (isActive) {
            const badge = document.createElement('span');
            badge.className = 'active-badge';
            badge.textContent = '当前使用';
            nameRow.appendChild(badge);
        }

        const model = document.createElement('div');
        model.className = 'provider-model';
        model.textContent = provider.model || '';

        info.append(nameRow, model);

        const actions = document.createElement('div');
        actions.className = 'provider-actions';
        actions.append(
            this.createIconButton(
                'edit-provider',
                '编辑',
                '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>'
            ),
            this.createIconButton(
                'delete-provider',
                '删除',
                '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>'
            )
        );

        item.append(icon, info, actions);
        return item;
    },

    createPromptItem(prompt) {
        const item = document.createElement('div');
        item.className = 'prompt-item';

        if (prompt.icon) {
            const icon = document.createElement('div');
            icon.className = 'prompt-icon';
            icon.textContent = prompt.icon;
            item.appendChild(icon);
        }

        const info = document.createElement('div');
        info.className = 'prompt-info';

        const name = document.createElement('div');
        name.className = 'prompt-name';
        name.textContent = prompt.name || '';

        const preview = document.createElement('div');
        preview.className = 'prompt-preview';
        preview.textContent = this.getPromptPreview(prompt.content || '');

        info.append(name, preview);
        item.appendChild(info);

        return item;
    },

    createIconButton(className, title, svgMarkup) {
        const button = document.createElement('button');
        button.className = `icon-btn ${className}`;
        button.title = title;
        button.type = 'button';
        button.innerHTML = svgMarkup;
        return button;
    },

    getPromptPreview(content) {
        if (!content) return '';
        const trimmed = content.replace(/\s+/g, ' ').trim();
        return trimmed.length > 56 ? `${trimmed.slice(0, 56)}…` : trimmed;
    }
};

window.App = App;

document.addEventListener('DOMContentLoaded', () => {
    App.init();
});
