const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API = require('../sidepanel/lib/api.js');
const Storage = require('../sidepanel/lib/storage.js');

function createSseResponse(chunks, { status = 200, contentType = 'text/event-stream' } = {}) {
    const encoder = new TextEncoder();
    let idx = 0;
    const stream = new ReadableStream({
        pull(controller) {
            if (idx < chunks.length) {
                controller.enqueue(encoder.encode(chunks[idx++]));
            } else {
                controller.close();
            }
        }
    });
    return new Response(stream, {
        status,
        headers: { 'Content-Type': contentType }
    });
}

test('manifest.json is valid Manifest V3 with required permissions and files', () => {
    const root = path.resolve(__dirname, '..');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.ok(manifest.permissions.includes('sidePanel'));
    assert.ok(manifest.permissions.includes('scripting'));
    assert.ok(manifest.permissions.includes('storage'));
    assert.ok(manifest.permissions.includes('contextMenus'));
    assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)));
    assert.ok(fs.existsSync(path.join(root, manifest.side_panel.default_path)));
});

test('all static getElementById calls in sidepanel JS match IDs in sidepanel/index.html', () => {
    const root = path.resolve(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'sidepanel', 'index.html'), 'utf8');
    const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));

    const jsFiles = [
        'sidepanel/app.js',
        'sidepanel/components/chat.js',
        'sidepanel/components/quick-actions.js',
        'sidepanel/lib/markdown.js'
    ];

    const missing = [];
    for (const relPath of jsFiles) {
        const src = fs.readFileSync(path.join(root, relPath), 'utf8');
        for (const match of src.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
            const id = match[1];
            if (!htmlIds.has(id)) {
                missing.push(`${relPath}: #${id}`);
            }
        }
    }

    assert.deepEqual(missing, [], `Missing DOM IDs in index.html: ${missing.join(', ')}`);
});

test('API presets have valid DeepSeek and Qwen 3.8 defaults', () => {
    assert.equal(API.presets.deepseek.defaultModel, 'deepseek-chat');
    assert.ok(API.presets.deepseek.models.includes('deepseek-chat'));
    assert.ok(API.presets.deepseek.models.includes('deepseek-reasoner'));

    assert.equal(API.presets.qwen.defaultModel, 'qwen3.8-plus');
    assert.ok(API.presets.qwen.models.includes('qwen3.8-plus'));
    assert.ok(API.presets.qwen.models.includes('qwen3.8-flash'));
    assert.ok(API.presets.qwen.models.includes('qwen3.8-max'));
});

test('API.normalizeBaseUrl strips trailing slashes and /chat/completions', () => {
    assert.equal(
        API.normalizeBaseUrl('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions/'),
        'https://dashscope.aliyuncs.com/compatible-mode/v1'
    );
    assert.equal(
        API.normalizeBaseUrl('  https://api.deepseek.com/v1///  '),
        'https://api.deepseek.com/v1'
    );
});

test('API.validateProvider rejects malformed API keys and URLs', () => {
    assert.throws(() => API.validateProvider({
        type: 'qwen',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-abc\ndef',
        model: 'qwen3.8-plus'
    }), /非法字符/);

    assert.throws(() => API.validateProvider({
        type: 'custom',
        baseUrl: 'not-a-url',
        apiKey: 'sk-test123',
        model: 'demo'
    }), /格式无效/);

    const valid = API.validateProvider({
        type: 'qwen',
        baseUrl: ' https://dashscope.aliyuncs.com/compatible-mode/v1/ ',
        apiKey: ' sk-valid-key ',
        model: ' qwen3.8-plus '
    });
    assert.equal(valid.apiKey, 'sk-valid-key');
    assert.equal(valid.model, 'qwen3.8-plus');
});

test('API Qwen3.8 thinking mode handling for streaming, non-streaming, and thinking-only models', () => {
    const qwen38 = {
        type: 'qwen',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-test',
        model: 'qwen3.8-plus',
        thinkingMode: 'auto'
    };

    assert.equal(API.supportsThinkingToggle(qwen38), true);

    const streamAuto = API.buildChatRequestBody(qwen38, [{ role: 'user', content: 'hi' }], true);
    assert.equal(streamAuto.enable_thinking, false);

    const streamOn = API.buildChatRequestBody(qwen38, [{ role: 'user', content: 'hi' }], true, { thinkingMode: 'on' });
    assert.equal(streamOn.enable_thinking, true);

    const nonStream = API.buildChatRequestBody({ ...qwen38, thinkingMode: 'on' }, [{ role: 'user', content: 'hi' }], false);
    assert.equal(nonStream.enable_thinking, false);

    // Thinking-only models must NOT get enable_thinking: false
    const qwq = { ...qwen38, model: 'qwq-plus', thinkingMode: 'off' };
    const qwqBody = API.buildChatRequestBody(qwq, [{ role: 'user', content: 'hi' }], true);
    assert.equal('enable_thinking' in qwqBody, false);

    // DeepSeek should never receive Qwen's enable_thinking param
    const ds = {
        type: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-ds',
        model: 'deepseek-reasoner'
    };
    const dsBody = API.buildChatRequestBody(ds, [{ role: 'user', content: 'hi' }], true);
    assert.equal('enable_thinking' in dsBody, false);
});

test('API.sanitizeMessages merges consecutive same-role messages and drops leading assistant', () => {
    const cleaned = API.sanitizeMessages([
        { role: 'assistant', content: 'orphan' },
        { role: 'system', content: 'sys1' },
        { role: 'user', content: 'q1' },
        { role: 'user', content: 'q2' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: '   ' },
        { role: 'user', content: 'q3' }
    ]);

    assert.deepEqual(cleaned, [
        { role: 'system', content: 'sys1' },
        { role: 'user', content: 'q1\n\nq2' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q3' }
    ]);
});

test('API.streamChat separates reasoning_content, inline <think> tags, and handles no-space SSE + flush', async () => {
    const origFetch = global.fetch;
    try {
        global.fetch = async () => createSseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"先思考"}}]}\n\n',
            'data:{"choices":[{"delta":{"content":"<thi"}}]}\n',
            'data: {"choices":[{"delta":{"content":"nk>补充思考</think>最终答案"}}]}\n',
            // Final line intentionally without trailing newline
            'data: {"choices":[{"delta":{"content":"！"},"finish_reason":"stop"}]}'
        ]);

        let gotContent = '';
        let gotReasoning = '';
        let completed = null;
        let errored = null;

        await API.streamChat(
            {
                type: 'qwen',
                baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                apiKey: 'sk-test',
                model: 'qwen3.8-max',
                thinkingMode: 'on'
            },
            [{ role: 'user', content: 'hello' }],
            (chunk) => {
                gotContent += chunk.content;
                gotReasoning += chunk.reasoning;
            },
            (res) => { completed = res; },
            (err) => { errored = err; }
        );

        assert.equal(errored, null);
        assert.equal(gotReasoning, '先思考补充思考');
        assert.equal(gotContent, '最终答案！');
        assert.equal(completed.content, '最终答案！');
        assert.equal(completed.reasoning, '先思考补充思考');
        assert.equal(completed.finishReason, 'stop');
    } finally {
        global.fetch = origFetch;
    }
});

test('API.streamChat automatically retries without enable_thinking on HTTP 400 rejection', async () => {
    const origFetch = global.fetch;
    const calls = [];
    try {
        global.fetch = async (_url, init) => {
            const body = JSON.parse(init.body);
            calls.push(body);
            if (calls.length === 1) {
                return new Response(
                    JSON.stringify({ error: { message: 'parameter.enable_thinking is not supported for this model' } }),
                    { status: 400, headers: { 'Content-Type': 'application/json' } }
                );
            }
            return createSseResponse([
                'data: {"choices":[{"delta":{"content":"重试成功"}}]}\n\n',
                'data: [DONE]\n\n'
            ]);
        };

        let completed = null;
        let errored = null;

        await API.streamChat(
            {
                type: 'qwen',
                baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                apiKey: 'sk-test',
                model: 'qwen3.8-plus'
            },
            [{ role: 'user', content: 'hi' }],
            () => {},
            (res) => { completed = res; },
            (err) => { errored = err; }
        );

        assert.equal(errored, null);
        assert.equal(calls.length, 2);
        assert.equal(calls[0].enable_thinking, false);
        assert.equal('enable_thinking' in calls[1], false);
        assert.equal(completed.content, '重试成功');
    } finally {
        global.fetch = origFetch;
    }
});

test('API.testConnection succeeds on first streamed reasoning or content token', async () => {
    const origFetch = global.fetch;
    try {
        global.fetch = async () => createSseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"ok"}}]}\n\n',
            'data: [DONE]\n\n'
        ]);

        const res = await API.testConnection({
            type: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-ds-test',
            model: 'deepseek-reasoner'
        });
        assert.equal(res.success, true);
        assert.match(res.message, /连接成功/);
    } finally {
        global.fetch = origFetch;
    }
});

test('Storage.normalizeUrlForHistory strips hash anchors but keeps SPA hash routes', () => {
    assert.equal(
        Storage.normalizeUrlForHistory('https://example.com/post/1#section-2'),
        'https://example.com/post/1'
    );
    assert.equal(
        Storage.normalizeUrlForHistory('https://example.com/#/docs/intro'),
        'https://example.com/#/docs/intro'
    );
});

test('Storage.compactMessagesForStorage trims oversized collapsed messages', () => {
    const huge = 'A'.repeat(10000);
    const compacted = Storage.compactMessagesForStorage([
        { role: 'user', content: huge, isCollapsed: true }
    ]);
    assert.ok(compacted[0].content.length < 4100);
    assert.match(compacted[0].content, /已省略过长页面正文/);
});
