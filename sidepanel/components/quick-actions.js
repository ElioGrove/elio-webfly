// WebFly Quick Actions Component
// 快捷操作按钮组件

const QuickActions = {
    container: null,
    prompts: [],
    disabled: false,

    async init() {
        this.container = document.getElementById('quick-actions-container');
        await this.loadPrompts();
        this.render();
    },

    async loadPrompts() {
        this.prompts = await Storage.getPrompts();
    },

    setDisabled(disabled) {
        this.disabled = Boolean(disabled);
        if (!this.container) return;
        this.container.querySelectorAll('.quick-action-btn').forEach(btn => {
            btn.disabled = this.disabled;
        });
    },

    render() {
        if (!this.container) return;
        this.container.innerHTML = '';

        this.prompts.forEach(prompt => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'quick-action-btn';
            btn.title = prompt.name;
            btn.disabled = this.disabled;

            if (prompt.icon) {
                const iconSpan = document.createElement('span');
                iconSpan.className = 'quick-action-icon';
                iconSpan.textContent = prompt.icon;
                btn.appendChild(iconSpan);
            }

            const nameSpan = document.createElement('span');
            nameSpan.textContent = prompt.name;
            btn.appendChild(nameSpan);

            btn.addEventListener('click', () => this.executePrompt(prompt));
            this.container.appendChild(btn);
        });
    },

    async executePrompt(prompt) {
        if (this.disabled) return;
        if (window.Chat) {
            await Chat.sendWithPrompt(prompt);
        }
    },

    async refresh() {
        await this.loadPrompts();
        this.render();
    }
};

window.QuickActions = QuickActions;
