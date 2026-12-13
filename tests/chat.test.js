const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Storage = require('../sidepanel/lib/storage.js');

function setup() {
    let url = 'https://one.example/';
    const reads = [];
    const replies = [];
    const window = {};
    const chrome = { runtime: { sendMessage: async () => ({ success: true, data: { url } }) } };
    const storage = {
        ...Storage,
        getChatHistoryByUrl(key) {
            return new Promise(resolve => reads.push({ key, resolve }));
        },
        async clearChatHistoryByUrl() {},
    };
    const API = {
        supportsThinkingToggle: () => false,
        streamChat: async (provider, messages, chunk, complete) => { replies.push(complete); },
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../sidepanel/components/chat.js'), 'utf8'),
        { window, chrome, Storage: storage, API, AbortController, setTimeout, clearTimeout });
    const chat = Object.assign(window.Chat, {
        renderMessages() {}, showToast() {}, addMessage() { return 'id'; },
        pageTitle: {}, pageMeta: {}, currentProvider: { model: 'test' },
        userInput: { value: 'draft', style: {} },
    });
    return { chat, reads, replies, switchTo(next) { url = next; return chat.loadPageInfo(); } };
}

test('late history reads cannot cross pages, even on a return to the same URL', async () => {
    const { chat, reads, switchTo } = setup();
    const first = chat.loadPageInfo();
    await new Promise(setImmediate);
    const second = switchTo('https://two.example/');
    await new Promise(setImmediate);
    const third = switchTo('https://one.example/');
    await new Promise(setImmediate);
    assert.equal(reads.length, 3);
    await chat.sendMessage();
    assert.equal(chat.userInput.value, 'draft');
    reads[2].resolve([{ content: 'latest' }]);
    await third;
    reads[0].resolve([{ content: 'obsolete' }]);
    reads[1].resolve([{ content: 'another page' }]);
    await Promise.all([first, second]);
    assert.equal(chat.messages[0].content, 'latest');
    assert.equal(chat.pageLoading, false);
});

test('clearing a conversation discards an in-flight history read', async () => {
    const { chat, reads } = setup();
    const load = chat.loadPageInfo();
    await new Promise(setImmediate);
    await chat.clearChat();
    reads[0].resolve([{ content: 'cleared' }]);
    await load;
    assert.equal(chat.messages.length, 0);
});

test('an old stream cannot finalize messages or release the new conversation lock', async () => {
    const { chat, replies } = setup();
    let finished = 0;
    chat.finalizeMessage = () => { finished++; };
    await chat.runAssistantCompletion();
    const previous = chat.activeRequest;
    chat.resetConversation();
    assert.equal(previous.controller.signal.aborted, true);
    await chat.runAssistantCompletion();
    replies[0]({ content: 'old reply' });
    assert.equal(finished, 0);
    assert.equal(chat.isLoading, true);
    replies[1]({ content: 'new reply' });
    assert.equal(finished, 1);
    assert.equal(chat.isLoading, false);
});

test('a missing provider keeps the draft intact', async () => {
    const { chat } = setup();
    chat.currentProvider = null;
    await chat.sendMessage();
    assert.equal(chat.userInput.value, 'draft');
});
