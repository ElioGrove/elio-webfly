// WebFly API Module
// OpenAI 兼容 API 封装（针对通义千问 Qwen / DeepSeek 等推理与对话模型深度适配）

const API = {
    // 提供商预设配置
    presets: {
        deepseek: {
            name: 'DeepSeek',
            icon: '🔮',
            baseUrl: 'https://api.deepseek.com/v1',
            models: ['deepseek-chat', 'deepseek-reasoner'],
            defaultModel: 'deepseek-chat',
            supportsThinkingToggle: false,
            hint: '官方常用模型：deepseek-chat（通用对话）、deepseek-reasoner（深度思考）'
        },
        qwen: {
            name: '通义千问 (Qwen)',
            icon: '🌟',
            baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            alternateBaseUrls: [
                { label: '中国内地 (北京)', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
                { label: '国际 (新加坡)', url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' }
            ],
            models: [
                'qwen3.8-plus',
                'qwen3.8-flash',
                'qwen3.8-max',
                'qwen3.7-plus',
                'qwen3.5-plus',
                'qwen-plus',
                'qwen-flash',
                'qwen-max',
                'qwen-turbo',
                'qwq-plus'
            ],
            defaultModel: 'qwen3.8-plus',
            supportsThinkingToggle: true,
            hint: 'Qwen3/3.8 系列请填完整模型 ID（如 qwen3.8-plus / qwen3.8-flash / qwen3.8-max）'
        },
        openai: {
            name: 'OpenAI',
            icon: '🤖',
            baseUrl: 'https://api.openai.com/v1',
            models: ['gpt-5.1-mini', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o4-mini'],
            defaultModel: 'gpt-4o-mini',
            supportsThinkingToggle: false,
            hint: 'OpenAI 官方接口或兼容代理地址'
        },
        gemini: {
            name: 'Gemini (Google)',
            icon: '✨',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
            models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash'],
            defaultModel: 'gemini-2.5-flash',
            supportsThinkingToggle: false,
            hint: '使用 Google AI Studio OpenAI 兼容端点'
        },
        openrouter: {
            name: 'OpenRouter',
            icon: '🔄',
            baseUrl: 'https://openrouter.ai/api/v1',
            models: [
                'deepseek/deepseek-chat',
                'qwen/qwen3-235b-a22b',
                'openai/gpt-4o-mini',
                'anthropic/claude-3.5-sonnet'
            ],
            defaultModel: 'deepseek/deepseek-chat',
            supportsThinkingToggle: false,
            hint: '聚合多模型路由平台，模型名格式为 provider/model'
        },
        custom: {
            name: '自定义',
            icon: '⚙️',
            baseUrl: '',
            models: [],
            defaultModel: '',
            supportsThinkingToggle: true,
            hint: '支持任意 OpenAI Chat Completions 兼容接口'
        }
    },

    // 规范化 Base URL（去掉末尾斜杠以及误填的 /chat/completions）
    normalizeBaseUrl(baseUrl) {
        if (!baseUrl || typeof baseUrl !== 'string') {
            return '';
        }

        let normalized = baseUrl.trim().replace(/\/+$/, '');
        normalized = normalized.replace(/\/chat\/completions$/i, '');
        return normalized.replace(/\/+$/, '');
    },

    // 规范化提供商配置
    normalizeProvider(provider) {
        if (!provider) {
            return null;
        }

        const preset = this.presets[provider.type] || {};
        const baseUrl = this.normalizeBaseUrl(provider.baseUrl || preset.baseUrl || '');
        const apiKey = (provider.apiKey || '').trim();
        const model = (provider.model || preset.defaultModel || '').trim();
        const thinkingMode = ['auto', 'off', 'on'].includes(provider.thinkingMode)
            ? provider.thinkingMode
            : 'auto';

        return {
            ...provider,
            baseUrl,
            apiKey,
            model,
            thinkingMode
        };
    },

    // 校验提供商基本配置
    validateProvider(rawProvider) {
        const provider = this.normalizeProvider(rawProvider);
        if (!provider) {
            throw new Error('未配置模型提供商，请先在设置中添加');
        }
        if (!provider.baseUrl) {
            throw new Error('API Base URL 未配置');
        }
        try {
            const parsed = new URL(provider.baseUrl);
            if (!['http:', 'https:'].includes(parsed.protocol)) {
                throw new Error('Base URL 必须以 http:// 或 https:// 开头');
            }
        } catch (err) {
            throw new Error(`API Base URL 格式无效: ${provider.baseUrl}`);
        }
        if (!provider.apiKey) {
            throw new Error('API Key 未配置');
        }
        if (/[^\x20-\x7E]/.test(provider.apiKey) || /\s/.test(provider.apiKey)) {
            throw new Error('API Key 包含空格、换行或非法字符，请重新检查并粘贴');
        }
        if (!provider.model) {
            throw new Error('模型名称未配置');
        }

        return provider;
    },

    isDashScopeEndpoint(provider) {
        return provider.type === 'qwen'
            || /dashscope|aliyuncs\.com/i.test(provider.baseUrl || '');
    },

    isDeepSeekEndpoint(provider) {
        return provider.type === 'deepseek'
            || /api\.deepseek\.com/i.test(provider.baseUrl || '');
    },

    // 仅支持思考模式的 Qwen 模型（不能传 enable_thinking: false，且仅支持流式）
    isQwenThinkingOnlyModel(model = '') {
        return /^(qwq|qvq)/i.test(model) || /(^|-)thinking(-|$)/i.test(model);
    },

    // 支持 enable_thinking 开关的 Qwen 混合推理模型（含 Qwen3 / Qwen3.5 / Qwen3.6 / Qwen3.7 / Qwen3.8 / Qwen4）
    isQwenHybridThinkingModel(model = '') {
        if (!model || this.isQwenThinkingOnlyModel(model)) {
            return false;
        }
        return /^qwen(3(\.\d+)?|4)(\b|-)/i.test(model)
            || /^qwen-(plus|flash|max|turbo)(-latest)?$/i.test(model);
    },

    // 判断当前模型是否支持在界面中切换思考模式
    supportsThinkingToggle(rawProvider) {
        const provider = this.normalizeProvider(rawProvider);
        if (!provider) return false;
        if (this.isDashScopeEndpoint(provider)) {
            return this.isQwenHybridThinkingModel(provider.model);
        }
        return false;
    },

    // 清理并规范化消息序列，避免 DeepSeek / Qwen 因连续相同角色或空内容报错
    sanitizeMessages(messages) {
        if (!Array.isArray(messages)) {
            return [];
        }

        const systemParts = [];
        const conversation = [];

        for (const msg of messages) {
            if (!msg || typeof msg.content !== 'string') continue;
            const content = msg.content.trim();
            if (!content) continue;

            if (msg.role === 'system') {
                systemParts.push(content);
                continue;
            }

            if (msg.role !== 'user' && msg.role !== 'assistant') {
                continue;
            }

            // 忽略开头的 assistant 消息（部分模型要求对话以 user 开始）
            if (conversation.length === 0 && msg.role === 'assistant') {
                continue;
            }

            const prev = conversation[conversation.length - 1];
            if (prev && prev.role === msg.role) {
                // 合并连续同角色消息，避免 deepseek-reasoner 等严格校验接口报 400
                prev.content = `${prev.content}\n\n${content}`;
            } else {
                conversation.push({ role: msg.role, content });
            }
        }

        const result = [];
        if (systemParts.length > 0) {
            result.push({ role: 'system', content: systemParts.join('\n\n') });
        }
        result.push(...conversation);

        return result;
    },

    // 构建请求体
    buildChatRequestBody(rawProvider, messages, stream, options = {}) {
        const provider = this.normalizeProvider(rawProvider);
        const cleanMessages = this.sanitizeMessages(messages);

        const requestBody = {
            model: provider.model,
            messages: cleanMessages,
            stream: Boolean(stream)
        };

        if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
            requestBody.max_tokens = options.maxTokens;
        }

        if (typeof options.temperature === 'number' && !this.isReasoningOnlyModel(provider)) {
            requestBody.temperature = options.temperature;
        }

        // DashScope / 通义千问思考模式参数处理
        if (!options.omitThinkingParam && this.isDashScopeEndpoint(provider)) {
            const thinkingOnly = this.isQwenThinkingOnlyModel(provider.model);
            const hybrid = this.isQwenHybridThinkingModel(provider.model);
            const mode = options.thinkingMode || provider.thinkingMode || 'auto';

            if (!thinkingOnly && hybrid) {
                if (!stream) {
                    // DashScope 明确要求：非流式调用必须显式设置 enable_thinking: false
                    requestBody.enable_thinking = false;
                } else if (mode === 'on') {
                    requestBody.enable_thinking = true;
                } else if (mode === 'off' || mode === 'auto') {
                    // 默认关闭思考以获得更快首字响应，用户可一键开启深度思考
                    requestBody.enable_thinking = false;
                }
            }
        }

        return requestBody;
    },

    isReasoningOnlyModel(provider) {
        if (!provider || !provider.model) return false;
        return /^deepseek-reasoner$/i.test(provider.model)
            || /^o[134](-|$)/i.test(provider.model)
            || this.isQwenThinkingOnlyModel(provider.model);
    },

    // 解析 HTTP 错误响应并生成友好提示
    async parseErrorResponse(response, provider) {
        let rawMessage = '';
        let errorCode = '';

        try {
            const errorText = await response.text();
            if (errorText) {
                try {
                    const errorData = JSON.parse(errorText);
                    rawMessage = errorData.error?.message
                        || errorData.message
                        || errorData.msg
                        || errorText;
                    errorCode = errorData.error?.code
                        || errorData.code
                        || errorData.error?.type
                        || '';
                } catch {
                    rawMessage = errorText.slice(0, 300);
                }
            }
        } catch {
            // 忽略读取失败
        }

        return {
            status: response.status,
            code: errorCode,
            rawMessage: rawMessage || `HTTP ${response.status} ${response.statusText || ''}`.trim(),
            friendlyMessage: this.formatApiError(response.status, rawMessage, errorCode, provider)
        };
    },

    formatApiError(status, rawMessage = '', errorCode = '', provider = null) {
        const lowerMsg = `${rawMessage} ${errorCode}`.toLowerCase();
        const model = provider?.model || '';

        if (status === 401 || lowerMsg.includes('invalid_api_key') || lowerMsg.includes('incorrect api key') || lowerMsg.includes('authentication')) {
            return `API Key 认证失败 (401)：请检查密钥是否正确或是否已过期。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (status === 402 || lowerMsg.includes('insufficient') || lowerMsg.includes('arrearage') || lowerMsg.includes('balance')) {
            return `账户余额不足或已欠费 (${status})：请前往模型服务商控制台充值。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (status === 429 || lowerMsg.includes('rate_limit') || lowerMsg.includes('throttl') || lowerMsg.includes('quota')) {
            return `请求频率超限或配额已用尽 (429)：请稍后重试。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (lowerMsg.includes('model') && (lowerMsg.includes('not exist') || lowerMsg.includes('not found') || lowerMsg.includes('does not exist') || lowerMsg.includes('invalid') || status === 404)) {
            let suggestion = '';
            if (provider && this.isDashScopeEndpoint(provider)) {
                suggestion = '\n建议：通义千问模型 ID 需写完整（如 qwen3.8-plus、qwen3.8-flash、qwen3.8-max、qwen-plus），可在设置中点击“获取模型”查看账号可用列表。';
            } else if (provider && this.isDeepSeekEndpoint(provider)) {
                suggestion = '\n建议：DeepSeek 官方 API 模型名应为 deepseek-chat 或 deepseek-reasoner。';
            }
            return `模型 "${model}" 不可用或不存在 (${status})。${suggestion}${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (lowerMsg.includes('enable_thinking') || lowerMsg.includes('thinking')) {
            return `思考模式参数不兼容 (${status})：${rawMessage}`;
        }

        if (lowerMsg.includes('context_length') || lowerMsg.includes('maximum context') || lowerMsg.includes('too long') || lowerMsg.includes('range of input length')) {
            return `输入内容超出模型上下文长度限制 (${status})：可尝试清空历史对话或减少上下文长度后重试。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (status === 404) {
            return `接口地址不存在 (404)：请检查 Base URL 是否正确（当前：${provider?.baseUrl || ''}）。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        if (status >= 500) {
            return `模型服务端暂时异常 (${status})：请稍后重试。${rawMessage ? `\n详情：${rawMessage}` : ''}`;
        }

        return rawMessage ? `请求失败 (${status})：${rawMessage}` : `请求失败 (HTTP ${status})`;
    },

    // 判断 400 错误是否因 enable_thinking 参数不被该模型/代理支持引起
    isThinkingParamRejection(errInfo) {
        if (!errInfo || errInfo.status !== 400) return false;
        const text = `${errInfo.rawMessage} ${errInfo.code}`.toLowerCase();
        return text.includes('enable_thinking')
            || text.includes('thinking')
            || text.includes('unknown field')
            || text.includes('extra_body')
            || text.includes('unrecognized request argument');
    },

    // 创建解析器，将可能内嵌在 content 中的 <think>...</think> 拆分为 reasoning 与 content
    createInlineThinkSplitter() {
        let inThink = false;
        let carry = '';
        const OPEN_TAG = '<think>';
        const CLOSE_TAG = '</think>';

        const findPartialPrefix = (str, tag) => {
            const maxLen = Math.min(str.length, tag.length - 1);
            for (let len = maxLen; len > 0; len--) {
                if (str.endsWith(tag.slice(0, len))) {
                    return len;
                }
            }
            return 0;
        };

        return {
            feed(text) {
                let input = carry + text;
                carry = '';
                let contentOut = '';
                let reasoningOut = '';

                while (input.length > 0) {
                    if (!inThink) {
                        const openIdx = input.indexOf(OPEN_TAG);
                        if (openIdx !== -1) {
                            contentOut += input.slice(0, openIdx);
                            input = input.slice(openIdx + OPEN_TAG.length);
                            inThink = true;
                        } else {
                            const partial = findPartialPrefix(input, OPEN_TAG);
                            if (partial > 0) {
                                contentOut += input.slice(0, input.length - partial);
                                carry = input.slice(input.length - partial);
                            } else {
                                contentOut += input;
                            }
                            break;
                        }
                    } else {
                        const closeIdx = input.indexOf(CLOSE_TAG);
                        if (closeIdx !== -1) {
                            reasoningOut += input.slice(0, closeIdx);
                            input = input.slice(closeIdx + CLOSE_TAG.length);
                            inThink = false;
                        } else {
                            const partial = findPartialPrefix(input, CLOSE_TAG);
                            if (partial > 0) {
                                reasoningOut += input.slice(0, input.length - partial);
                                carry = input.slice(input.length - partial);
                            } else {
                                reasoningOut += input;
                            }
                            break;
                        }
                    }
                }

                return { content: contentOut, reasoning: reasoningOut };
            },

            flush() {
                if (!carry) return { content: '', reasoning: '' };
                const remaining = carry;
                carry = '';
                return inThink
                    ? { content: '', reasoning: remaining }
                    : { content: remaining, reasoning: '' };
            }
        };
    },

    // 从单个 SSE JSON 数据块中提取文本和思考内容
    extractStreamDelta(data) {
        if (!data || typeof data !== 'object') {
            return { content: '', reasoning: '', finishReason: null, usage: null, error: null };
        }

        if (data.error) {
            const msg = typeof data.error === 'string'
                ? data.error
                : (data.error.message || JSON.stringify(data.error));
            return { content: '', reasoning: '', finishReason: null, usage: null, error: msg };
        }

        const choice = data.choices?.[0];
        const delta = choice?.delta || choice?.message || {};

        let content = '';
        if (typeof delta.content === 'string') {
            content = delta.content;
        } else if (Array.isArray(delta.content)) {
            content = delta.content
                .map(part => (typeof part === 'string' ? part : (part?.text || '')))
                .join('');
        }

        let reasoning = '';
        if (typeof delta.reasoning_content === 'string') {
            reasoning = delta.reasoning_content;
        } else if (typeof delta.reasoning === 'string') {
            reasoning = delta.reasoning;
        }

        return {
            content,
            reasoning,
            finishReason: choice?.finish_reason || null,
            usage: data.usage || null,
            error: null
        };
    },

    // 向后兼容辅助方法
    extractStreamText(data) {
        const { content, reasoning } = this.extractStreamDelta(data);
        return content || reasoning || '';
    },

    extractMessageText(data) {
        const message = data?.choices?.[0]?.message;
        if (!message) return '';
        if (typeof message.content === 'string' && message.content) {
            return message.content;
        }
        if (typeof message.reasoning_content === 'string' && message.reasoning_content) {
            return message.reasoning_content;
        }
        return '';
    },

    // 发送聊天请求（流式，支持思考内容分离、自动参数降级重试与空闲超时回调）
    async streamChat(rawProvider, messages, onChunk, onComplete, onError, options = {}) {
        let provider;
        try {
            provider = this.validateProvider(rawProvider);
        } catch (err) {
            onError(err);
            return;
        }

        const url = `${provider.baseUrl}/chat/completions`;

        const sendFetch = async (omitThinkingParam) => {
            const requestBody = this.buildChatRequestBody(provider, messages, true, {
                ...options,
                omitThinkingParam
            });

            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${provider.apiKey}`
                },
                body: JSON.stringify(requestBody),
                signal: options.signal
            });

            return { response, requestBody };
        };

        try {
            let { response, requestBody } = await sendFetch(false);

            // 若接口拒绝 enable_thinking 参数（例如某些仅思考模型或第三方代理），自动去掉该参数重试一次
            if (!response.ok && Object.prototype.hasOwnProperty.call(requestBody, 'enable_thinking')) {
                const errInfo = await this.parseErrorResponse(response, provider);
                if (this.isThinkingParamRejection(errInfo)) {
                    console.warn('[WebFly] 服务端不支持 enable_thinking 参数，自动兼容重试:', errInfo.rawMessage);
                    ({ response } = await sendFetch(true));
                } else {
                    throw new Error(errInfo.friendlyMessage);
                }
            }

            if (!response.ok) {
                const errInfo = await this.parseErrorResponse(response, provider);
                throw new Error(errInfo.friendlyMessage);
            }

            // 兼容某些代理忽略 stream: true 直接返回 application/json 的情况
            const contentType = (response.headers.get('content-type') || '').toLowerCase();
            if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
                const jsonData = await response.json();
                const delta = this.extractStreamDelta(jsonData);
                if (delta.error) {
                    throw new Error(delta.error);
                }
                const splitter = this.createInlineThinkSplitter();
                const split = splitter.feed(delta.content);
                const flushed = splitter.flush();
                const finalContent = split.content + flushed.content;
                const finalReasoning = delta.reasoning + split.reasoning + flushed.reasoning;

                if (finalContent || finalReasoning) {
                    onChunk({ content: finalContent, reasoning: finalReasoning });
                }
                onComplete({
                    content: finalContent,
                    reasoning: finalReasoning,
                    usage: delta.usage,
                    finishReason: delta.finishReason
                });
                return;
            }

            if (!response.body) {
                throw new Error('响应流不可用，请检查接口配置');
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            const splitter = this.createInlineThinkSplitter();

            let buffer = '';
            let fullContent = '';
            let fullReasoning = '';
            let usage = null;
            let finishReason = null;

            const processLine = (rawLine) => {
                const line = rawLine.trim();
                if (!line || line.startsWith(':')) return;

                let payload = line;
                if (line.startsWith('data:')) {
                    payload = line.slice(5).trim();
                } else if (!line.startsWith('{')) {
                    return;
                }

                if (!payload || payload === '[DONE]') return;

                let data;
                try {
                    data = JSON.parse(payload);
                } catch {
                    return;
                }

                const delta = this.extractStreamDelta(data);
                if (delta.error) {
                    throw new Error(delta.error);
                }
                if (delta.usage) {
                    usage = delta.usage;
                }
                if (delta.finishReason) {
                    finishReason = delta.finishReason;
                }

                let chunkContent = '';
                let chunkReasoning = delta.reasoning || '';

                if (delta.content) {
                    const split = splitter.feed(delta.content);
                    chunkContent += split.content;
                    chunkReasoning += split.reasoning;
                }

                if (chunkContent || chunkReasoning) {
                    fullContent += chunkContent;
                    fullReasoning += chunkReasoning;
                    onChunk({ content: chunkContent, reasoning: chunkReasoning });
                }
            };

            while (true) {
                const { done, value } = await reader.read();

                if (done) {
                    // 处理缓冲区中可能残留的最后一行
                    const remaining = decoder.decode();
                    if (remaining) {
                        buffer += remaining;
                    }
                    if (buffer.trim()) {
                        for (const line of buffer.split(/\r?\n/)) {
                            processLine(line);
                        }
                    }

                    const flushed = splitter.flush();
                    if (flushed.content || flushed.reasoning) {
                        fullContent += flushed.content;
                        fullReasoning += flushed.reasoning;
                        onChunk({ content: flushed.content, reasoning: flushed.reasoning });
                    }

                    if (!fullContent && !fullReasoning) {
                        throw new Error('模型返回了空内容，请检查模型名称或稍后重试');
                    }

                    onComplete({
                        content: fullContent,
                        reasoning: fullReasoning,
                        usage,
                        finishReason
                    });
                    break;
                }

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';

                for (const line of lines) {
                    processLine(line);
                }
            }
        } catch (error) {
            if (error?.name === 'AbortError') {
                onError(error);
                return;
            }

            // 将浏览器 fetch 网络错误转化为更易理解的提示
            if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
                onError(new Error(`网络连接失败：无法访问 ${provider.baseUrl}，请检查网络、代理或 Base URL 是否正确`));
                return;
            }

            onError(error instanceof Error ? error : new Error(String(error)));
        }
    },

    // 发送聊天请求（非流式）
    async chat(rawProvider, messages, options = {}) {
        const provider = this.validateProvider(rawProvider);
        const url = `${provider.baseUrl}/chat/completions`;
        const requestBody = this.buildChatRequestBody(provider, messages, false, options);

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${provider.apiKey}`
            },
            body: JSON.stringify(requestBody),
            signal: options.signal
        });

        if (!response.ok) {
            const errInfo = await this.parseErrorResponse(response, provider);
            throw new Error(errInfo.friendlyMessage);
        }

        const data = await response.json();
        return this.extractMessageText(data);
    },

    // 获取模型列表（如果 API 支持）
    async getModels(rawProvider) {
        const provider = this.normalizeProvider(rawProvider);
        if (!provider || !provider.baseUrl || !provider.apiKey) {
            throw new Error('请先填写 Base URL 和 API Key');
        }

        const url = `${provider.baseUrl}/models`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);

        try {
            const response = await fetch(url, {
                headers: {
                    'Authorization': `Bearer ${provider.apiKey}`
                },
                signal: controller.signal
            });

            if (!response.ok) {
                const errInfo = await this.parseErrorResponse(response, provider);
                throw new Error(errInfo.friendlyMessage);
            }

            const data = await response.json();
            const list = Array.isArray(data?.data) ? data.data : [];
            const ids = list
                .map(m => (typeof m === 'string' ? m : m?.id))
                .filter(Boolean);

            return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
        } catch (error) {
            if (error?.name === 'AbortError') {
                throw new Error('获取模型列表超时，请检查网络连接');
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    },

    // 测试 API 连接（采用与实际对话一致的流式路径，兼容 Qwen3.8 / QwQ / DeepSeek Reasoner）
    async testConnection(rawProvider) {
        const startTime = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);

        return new Promise((resolve) => {
            let settled = false;
            const done = (result) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(result);
            };

            const testMessages = [{ role: 'user', content: 'Hi' }];

            this.streamChat(
                rawProvider,
                testMessages,
                (chunk) => {
                    if (chunk && (chunk.content || chunk.reasoning)) {
                        const latency = Date.now() - startTime;
                        controller.abort();
                        done({
                            success: true,
                            latency,
                            message: `连接成功（首字耗时 ${latency}ms）`
                        });
                    }
                },
                () => {
                    const latency = Date.now() - startTime;
                    done({
                        success: true,
                        latency,
                        message: `连接成功（耗时 ${latency}ms）`
                    });
                },
                (error) => {
                    if (settled) return;
                    if (error?.name === 'AbortError') {
                        done({
                            success: false,
                            message: '连接测试超时（25秒），请检查网络或 API 地址'
                        });
                        return;
                    }
                    done({
                        success: false,
                        message: error?.message || '连接失败'
                    });
                },
                {
                    signal: controller.signal,
                    maxTokens: 16
                }
            );
        });
    }
};

// 导出（兼容浏览器与 Node 测试环境）
if (typeof window !== 'undefined') {
    window.API = API;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
}
