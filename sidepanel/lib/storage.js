// WebFly Storage Module
// Chrome Storage API 封装（配置、历史记录 LRU 管理、主题与上下文偏好）

const Storage = {
    MAX_HISTORY_URLS: 60,
    MAX_MESSAGES_PER_URL: 60,
    MAX_STORED_MESSAGE_CHARS: 16000,

    // 默认配置
    defaults: {
        providers: [],
        activeProviderId: null,
        prompts: [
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
        ],
        theme: 'auto',
        contextMaxChars: 24000
    },
    localKeys: new Set(['providers', 'activeProviderId']),
    migrationPromise: null,

    // 规范化 URL 作为历史记录 Key（去掉页内锚点 #section，但保留 SPA 哈希路由 #/...）
    normalizeUrlForHistory(url) {
        if (!url || typeof url !== 'string') return '';
        try {
            const parsed = new URL(url);
            if (parsed.hash && !parsed.hash.startsWith('#/')) {
                parsed.hash = '';
            }
            return parsed.toString();
        } catch {
            return url;
        }
    },

    // 获取所有设置
    async getAll() {
        await this.ensureSensitiveDataMigration();

        const [syncData, localData] = await Promise.all([
            this.getFromArea('sync', {
                prompts: this.defaults.prompts,
                theme: this.defaults.theme,
                contextMaxChars: this.defaults.contextMaxChars
            }),
            this.getFromArea('local', {
                providers: this.defaults.providers,
                activeProviderId: this.defaults.activeProviderId
            })
        ]);

        return { ...syncData, ...localData };
    },

    // 获取单个设置
    async get(key) {
        await this.ensureSensitiveDataMigration();
        const area = this.getStorageAreaName(key);
        const result = await this.getFromArea(area, { [key]: this.defaults[key] });
        return result[key];
    },

    // 设置单个值
    async set(key, value) {
        await this.ensureSensitiveDataMigration();
        const area = this.getStorageAreaName(key);
        await this.setToArea(area, { [key]: value });
    },

    // 设置多个值
    async setMultiple(data) {
        await this.ensureSensitiveDataMigration();

        const syncData = {};
        const localData = {};

        Object.entries(data).forEach(([key, value]) => {
            if (this.getStorageAreaName(key) === 'local') {
                localData[key] = value;
            } else {
                syncData[key] = value;
            }
        });

        if (Object.keys(syncData).length > 0) {
            await this.setToArea('sync', syncData);
        }

        if (Object.keys(localData).length > 0) {
            await this.setToArea('local', localData);
        }
    },

    // ===== 提供商管理 =====

    async getProviders() {
        return await this.get('providers') || [];
    },

    async getActiveProvider() {
        const providers = await this.getProviders();
        const activeId = await this.get('activeProviderId');
        return providers.find(p => p.id === activeId) || providers[0] || null;
    },

    async addProvider(provider) {
        const providers = await this.getProviders();
        const newProvider = {
            id: this.generateId(),
            ...provider,
            createdAt: Date.now()
        };
        providers.push(newProvider);
        await this.set('providers', providers);

        if (providers.length === 1) {
            await this.set('activeProviderId', newProvider.id);
        }

        return newProvider;
    },

    async updateProvider(id, updates) {
        const providers = await this.getProviders();
        const index = providers.findIndex(p => p.id === id);
        if (index !== -1) {
            providers[index] = { ...providers[index], ...updates, updatedAt: Date.now() };
            await this.set('providers', providers);
            return providers[index];
        }
        return null;
    },

    async deleteProvider(id) {
        let providers = await this.getProviders();
        providers = providers.filter(p => p.id !== id);
        await this.set('providers', providers);

        const activeId = await this.get('activeProviderId');
        if (activeId === id) {
            await this.set('activeProviderId', providers[0]?.id || null);
        }
    },

    async setActiveProvider(id) {
        await this.set('activeProviderId', id);
    },

    // ===== Prompt 管理 =====

    async getPrompts() {
        return await this.get('prompts') || [];
    },

    async addPrompt(prompt) {
        const prompts = await this.getPrompts();
        const newPrompt = {
            id: this.generateId(),
            ...prompt,
            createdAt: Date.now()
        };
        prompts.push(newPrompt);
        await this.set('prompts', prompts);
        return newPrompt;
    },

    async updatePrompt(id, updates) {
        const prompts = await this.getPrompts();
        const index = prompts.findIndex(p => p.id === id);
        if (index !== -1) {
            prompts[index] = { ...prompts[index], ...updates };
            await this.set('prompts', prompts);
            return prompts[index];
        }
        return null;
    },

    async deletePrompt(id) {
        let prompts = await this.getPrompts();
        prompts = prompts.filter(p => p.id !== id);
        await this.set('prompts', prompts);
    },

    async resetDefaultPrompts() {
        await this.set('prompts', this.defaults.prompts.map(p => ({ ...p })));
        return await this.getPrompts();
    },

    // ===== 主题与偏好 =====

    async getTheme() {
        return (await this.get('theme')) || 'auto';
    },

    async setTheme(theme) {
        await this.set('theme', theme);
    },

    async getContextMaxChars() {
        const val = Number(await this.get('contextMaxChars'));
        return Number.isFinite(val) && val >= 2000 ? val : this.defaults.contextMaxChars;
    },

    async setContextMaxChars(maxChars) {
        const safeVal = Math.max(2000, Math.min(40000, Number(maxChars) || this.defaults.contextMaxChars));
        await this.set('contextMaxChars', safeVal);
    },

    // ===== 按 URL 存储聊天历史（带 LRU 淘汰与容量保护） =====

    compactMessagesForStorage(messages) {
        if (!Array.isArray(messages)) return [];
        return messages
            .slice(-this.MAX_MESSAGES_PER_URL)
            .map(msg => {
                const copy = { ...msg };
                // 快捷操作产生的超长页面正文消息仅存储截断摘要，避免撑爆 storage 配额
                if (copy.isCollapsed && typeof copy.content === 'string' && copy.content.length > 4000) {
                    copy.content = `${copy.content.slice(0, 4000)}\n...[已省略过长页面正文以节省存储空间]`;
                } else if (typeof copy.content === 'string' && copy.content.length > this.MAX_STORED_MESSAGE_CHARS) {
                    copy.content = copy.content.slice(0, this.MAX_STORED_MESSAGE_CHARS);
                }
                if (typeof copy.reasoning === 'string' && copy.reasoning.length > 8000) {
                    copy.reasoning = copy.reasoning.slice(0, 8000);
                }
                return copy;
            });
    },

    async getChatHistoryByUrl(url) {
        const key = this.normalizeUrlForHistory(url);
        if (!key) return [];

        const result = await this.getFromArea('local', { chatsByUrl: {} });
        const chats = result.chatsByUrl || {};
        return chats[key] || chats[url] || [];
    },

    async saveChatHistoryByUrl(url, messages) {
        const key = this.normalizeUrlForHistory(url);
        if (!key) return;

        const result = await this.getFromArea('local', { chatsByUrl: {}, chatUrlOrder: [] });
        const chatsByUrl = result.chatsByUrl || {};
        let chatUrlOrder = Array.isArray(result.chatUrlOrder) ? result.chatUrlOrder : Object.keys(chatsByUrl);

        chatsByUrl[key] = this.compactMessagesForStorage(messages);

        // 更新 LRU 顺序
        chatUrlOrder = chatUrlOrder.filter(item => item !== key);
        chatUrlOrder.push(key);

        // 超出上限时淘汰最旧的页面对话记录
        while (chatUrlOrder.length > this.MAX_HISTORY_URLS) {
            const oldestKey = chatUrlOrder.shift();
            delete chatsByUrl[oldestKey];
        }

        try {
            await this.setToArea('local', { chatsByUrl, chatUrlOrder });
        } catch (error) {
            // 若仍触发配额错误，清理最旧一半历史后重试一次
            if (/quota/i.test(error?.message || '')) {
                const half = Math.max(1, Math.floor(chatUrlOrder.length / 2));
                const removed = chatUrlOrder.splice(0, half);
                removed.forEach(oldKey => delete chatsByUrl[oldKey]);
                await this.setToArea('local', { chatsByUrl, chatUrlOrder });
            } else {
                throw error;
            }
        }
    },

    async clearChatHistoryByUrl(url) {
        const key = this.normalizeUrlForHistory(url);
        const result = await this.getFromArea('local', { chatsByUrl: {}, chatUrlOrder: [] });
        const chatsByUrl = result.chatsByUrl || {};
        const chatUrlOrder = (result.chatUrlOrder || []).filter(item => item !== key && item !== url);

        delete chatsByUrl[key];
        if (url && url !== key) {
            delete chatsByUrl[url];
        }

        await this.setToArea('local', { chatsByUrl, chatUrlOrder });
    },

    async clearAllChatHistory() {
        await this.setToArea('local', { chatsByUrl: {}, chatUrlOrder: [] });
    },

    // ===== 工具函数 =====

    async ensureSensitiveDataMigration() {
        if (!this.migrationPromise) {
            this.migrationPromise = this.runSensitiveDataMigration();
        }
        return this.migrationPromise;
    },

    async runSensitiveDataMigration() {
        const localData = await this.getFromArea('local', {
            providers: this.defaults.providers,
            activeProviderId: this.defaults.activeProviderId
        });
        const syncData = await this.getFromArea('sync', {
            providers: this.defaults.providers,
            activeProviderId: this.defaults.activeProviderId
        });

        const migrationData = {};
        const shouldMigrateProviders = (!Array.isArray(localData.providers) || localData.providers.length === 0)
            && Array.isArray(syncData.providers)
            && syncData.providers.length > 0;

        if (shouldMigrateProviders) {
            migrationData.providers = syncData.providers;
        }

        const shouldMigrateActiveProvider = !localData.activeProviderId && !!syncData.activeProviderId;
        if (shouldMigrateActiveProvider) {
            migrationData.activeProviderId = syncData.activeProviderId;
        }

        if (Object.keys(migrationData).length > 0) {
            await this.setToArea('local', migrationData);
        }

        await this.removeFromArea('sync', ['providers', 'activeProviderId']);
    },

    getStorageAreaName(key) {
        return this.localKeys.has(key) ? 'local' : 'sync';
    },

    getStorageArea(area) {
        return chrome.storage[area];
    },

    getFromArea(area, defaults) {
        const storageArea = this.getStorageArea(area);
        return new Promise((resolve, reject) => {
            storageArea.get(defaults, (result) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                resolve(result);
            });
        });
    },

    setToArea(area, data) {
        const storageArea = this.getStorageArea(area);
        return new Promise((resolve, reject) => {
            storageArea.set(data, () => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                resolve();
            });
        });
    },

    removeFromArea(area, keys) {
        const storageArea = this.getStorageArea(area);
        return new Promise((resolve, reject) => {
            storageArea.remove(keys, () => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                resolve();
            });
        });
    },

    generateId() {
        return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 11);
    }
};

// 导出（兼容浏览器与 Node 测试环境）
if (typeof window !== 'undefined') {
    window.Storage = Storage;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
}
