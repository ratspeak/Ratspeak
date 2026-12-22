'use strict';
// A small DOM for the dashboard suites: HTML parsing, selectors, events and focus, enough to drive
// shipped controllers (RS.kit.agreement, the welcome, setup) without a browser. Kept byte-identical
// with the other app's copy.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

function decode(text) {
    return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, name) => {
        if (Object.prototype.hasOwnProperty.call(ENTITIES, name)) return ENTITIES[name];
        if (/^#x/i.test(name)) return String.fromCodePoint(parseInt(name.slice(2), 16));
        if (/^#/.test(name)) return String.fromCodePoint(parseInt(name.slice(1), 10));
        return all;
    });
}
const escText = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = text => escText(text).replace(/"/g, '&quot;');

// The tree's links stay out of util.inspect, which a failing assertion runs without custom inspectors:
// walking the whole page there takes minutes.
function links(node, values) {
    for (const [key, value] of Object.entries(values)) Object.defineProperty(node, key, { value, writable: true, enumerable: false });
}

function siblingAfter(node) {
    const list = node.parentNode ? node.parentNode.childNodes : [];
    const at = list.indexOf(node);
    return at >= 0 ? list[at + 1] || null : null;
}

class Text {
    constructor(doc, data) { this.nodeType = 3; this.data = data; links(this, { ownerDocument: doc, parentNode: null }); }
    get nextSibling() { return siblingAfter(this); }
    get textContent() { return this.data; }
    set textContent(value) { this.data = String(value); }
}

class Element {
    constructor(doc, tag) {
        this.nodeType = 1;
        this.tagName = tag.toUpperCase();
        this.localName = tag.toLowerCase();
        this.attributes = new Map();
        links(this, { ownerDocument: doc, childNodes: [], parentNode: null, listeners: [] });
        this.style = { setProperty(name, value) { this[name] = String(value); } };
        this.value = '';
        this.scrollTop = 0;
        const element = this;
        this.classList = {
            contains: name => element._classes().includes(name),
            add: (...names) => element._setClasses(element._classes().concat(names.filter(n => !element._classes().includes(n)))),
            remove: (...names) => element._setClasses(element._classes().filter(n => !names.includes(n))),
            toggle(name, force) {
                const on = force === undefined ? !this.contains(name) : !!force;
                if (on) this.add(name); else this.remove(name);
                return on;
            }
        };
        this.dataset = new Proxy({}, {
            get: (_, key) => typeof key === 'string' ? element.getAttribute('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())) ?? undefined : undefined,
            set: (_, key, value) => { element.setAttribute('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), value); return true; },
            deleteProperty: (_, key) => { element.removeAttribute('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())); return true; },
            has: (_, key) => element.hasAttribute('data-' + String(key).replace(/[A-Z]/g, c => '-' + c.toLowerCase())),
            ownKeys: () => Array.from(element.attributes.keys()).filter(k => k.startsWith('data-'))
                .map(k => k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())),
            getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true })
        });
    }
    _classes() { return (this.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
    _setClasses(list) { this.setAttribute('class', list.join(' ')); }
    get className() { return this.getAttribute('class') || ''; }
    set className(value) { this.setAttribute('class', value); }
    get id() { return this.getAttribute('id') || ''; }
    set id(value) { this.setAttribute('id', value); }
    get type() { return this.getAttribute('type') || ''; }
    set type(value) { this.setAttribute('type', value); }
    get hidden() { return this.hasAttribute('hidden'); }
    set hidden(on) { if (on) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
    get disabled() { return this.hasAttribute('disabled'); }
    set disabled(on) { if (on) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstElementChild() { return this.children[0] || null; }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get isConnected() {
        let node = this;
        while (node.parentNode) node = node.parentNode;
        return node === this.ownerDocument.documentElement;
    }
    get offsetParent() { return this.isConnected ? this.parentNode : null; }
    get offsetWidth() { return 100; }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    setAttribute(name, value) {
        this.attributes.set(name, String(value));
        if (name === 'style') {
            String(value).split(';').forEach(rule => {
                const at = rule.indexOf(':');
                if (at > 0) this.style[rule.slice(0, at).trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = rule.slice(at + 1).trim();
            });
        }
    }
    removeAttribute(name) { this.attributes.delete(name); }
    hasAttribute(name) { return this.attributes.has(name); }
    getAttributeNames() { return Array.from(this.attributes.keys()); }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() { return siblingAfter(this); }
    get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
    set textContent(value) {
        this.childNodes.forEach(n => { n.parentNode = null; });
        this.childNodes = value === '' || value == null ? [] : [this._adopt(new Text(this.ownerDocument, String(value)))];
    }
    get innerHTML() { return this.childNodes.map(serialize).join(''); }
    set innerHTML(html) {
        this.childNodes.forEach(n => { n.parentNode = null; });
        this.childNodes = [];
        parse(this.ownerDocument, String(html), this);
    }
    get outerHTML() { return serialize(this); }
    set outerHTML(html) {
        const parent = this.parentNode, holder = this.ownerDocument.createElement('div');
        holder.innerHTML = html;
        holder.childNodes.slice().forEach(node => parent.insertBefore(node, this));
        parent.removeChild(this);
    }
    _adopt(node) {
        if (node.parentNode) node.parentNode.removeChild(node);
        node.parentNode = this;
        return node;
    }
    appendChild(node) { this.childNodes.push(this._adopt(node)); return node; }
    insertBefore(node, before) {
        const at = before ? this.childNodes.indexOf(before) : -1;
        this._adopt(node);
        if (at < 0) this.childNodes.push(node); else this.childNodes.splice(at, 0, node);
        return node;
    }
    removeChild(node) {
        const at = this.childNodes.indexOf(node);
        if (at >= 0) this.childNodes.splice(at, 1);
        node.parentNode = null;
        return node;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    contains(node) {
        for (let n = node; n; n = n.parentNode) if (n === this) return true;
        return false;
    }
    _descendants(out = []) {
        this.children.forEach(child => { out.push(child); child._descendants(out); });
        return out;
    }
    querySelectorAll(selector) { return this._descendants().filter(el => matches(el, selector, this)); }
    querySelector(selector) { return this._descendants().find(el => matches(el, selector, this)) || null; }
    matches(selector) { return matches(this, selector); }
    closest(selector) {
        for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matches(n, selector)) return n;
        return null;
    }
    addEventListener(type, fn, options) {
        const capture = options === true || !!(options && options.capture);
        this.listeners.push({ type, fn, capture });
    }
    removeEventListener(type, fn) { this.listeners = this.listeners.filter(l => l.type !== type || l.fn !== fn); }
    dispatchEvent(event) { return dispatch(this, event); }
    click() { return dispatch(this, makeEvent('click')); }
    focus() {
        const doc = this.ownerDocument;
        if (this.disabled || doc.activeElement === this) return;
        const previous = doc.activeElement;
        if (previous && previous !== doc.body) previous.blur();
        doc.activeElement = this;
        doc.focusLog.push(this);
        if (this.isConnected) dispatch(this, makeEvent('focusin'));
    }
    blur() {
        const doc = this.ownerDocument;
        if (doc.activeElement !== this) return;
        doc.activeElement = doc.body;
        if (this.isConnected) dispatch(this, makeEvent('focusout'));
    }
    getBoundingClientRect() { return { top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 }; }
    // A failed assertion prints the element, not the whole document it belongs to.
    [Symbol.for('nodejs.util.inspect.custom')]() {
        return '<' + this.localName + (this.id ? '#' + this.id : '') + (this.className ? '.' + this._classes().join('.') : '') + '>';
    }
    scrollIntoView() {}
}

function serialize(node) {
    if (node.nodeType === 3) return escText(node.data);
    const attrs = Array.from(node.attributes).map(([k, v]) => (v === '' ? ' ' + k : ' ' + k + '="' + escAttr(v) + '"')).join('');
    if (VOID.has(node.localName)) return '<' + node.localName + attrs + '>';
    return '<' + node.localName + attrs + '>' + node.childNodes.map(serialize).join('') + '</' + node.localName + '>';
}

function parse(doc, html, root) {
    const stack = [root];
    const tag = /<!--[^]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
    let last = 0;
    let m;
    const text = chunk => { if (chunk) stack[stack.length - 1].appendChild(new Text(doc, decode(chunk))); };
    while ((m = tag.exec(html))) {
        text(html.slice(last, m.index));
        last = tag.lastIndex;
        if (m[0].startsWith('<!--')) continue;
        if (m[1]) {
            const name = m[1].toLowerCase();
            for (let i = stack.length - 1; i > 0; i--) {
                if (stack[i].localName === name) { stack.length = i; break; }
            }
            continue;
        }
        const el = new Element(doc, m[2]);
        (m[3] || '').replace(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, (_, key, a, b, c) => {
            el.setAttribute(key.toLowerCase(), decode(a ?? b ?? c ?? ''));
            return '';
        });
        if (el.localName === 'input' && el.hasAttribute('value')) el.value = el.getAttribute('value');
        stack[stack.length - 1].appendChild(el);
        if (!m[4] && !VOID.has(el.localName)) stack.push(el);
    }
    text(html.slice(last));
}

// Selectors: tag, #id, .class, [attr], [attr="v"], :not(simple), descendant and child combinators, lists.
function splitTop(text, sep) {
    const out = [];
    let depth = 0, quote = '', start = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) { if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'") quote = c;
        else if (c === '[' || c === '(') depth++;
        else if (c === ']' || c === ')') depth--;
        else if (depth === 0 && sep(c, i)) { out.push(text.slice(start, i)); start = i + 1; }
    }
    out.push(text.slice(start));
    return out;
}

function compoundMatches(el, compound) {
    const re = /^([a-zA-Z][\w-]*|\*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([~^$*|]?=)(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]|:not\(((?:[^()]|\([^()]*\))*)\)/g;
    let m, pos = 0;
    while ((m = re.exec(compound)) && m.index === pos) {
        pos = re.lastIndex;
        if (m[1] && m[1] !== '*' && el.localName !== m[1].toLowerCase()) return false;
        if (m[2] && el.id !== m[2]) return false;
        if (m[3] && !el.classList.contains(m[3])) return false;
        if (m[4]) {
            const value = el.getAttribute(m[4]);
            if (value === null) return false;
            const want = m[6] ?? m[7] ?? m[8];
            if (m[5] === '=' && value !== want) return false;
            if (m[5] === '^=' && !value.startsWith(want)) return false;
            if (m[5] === '*=' && !value.includes(want)) return false;
            if (m[5] === '~=' && !value.split(/\s+/).includes(want)) return false;
        }
        if (m[9] !== undefined && compoundMatches(el, m[9].trim())) return false;
    }
    if (pos !== compound.length) throw new Error('mini_dom: unsupported selector ' + compound);
    return true;
}

function complexMatches(el, parts, scope) {
    let i = parts.length - 1;
    if (!compoundMatches(el, parts[i].compound)) return false;
    let node = el;
    while (i > 0) {
        const combinator = parts[i].combinator;
        i--;
        if (combinator === '>') {
            node = node.parentNode;
            if (!node || node.nodeType !== 1 || node === scope || !compoundMatches(node, parts[i].compound)) return false;
        } else {
            do { node = node.parentNode; } while (node && node.nodeType === 1 && node !== scope && !compoundMatches(node, parts[i].compound));
            if (!node || node.nodeType !== 1 || node === scope) return false;
        }
    }
    return true;
}

function parseComplex(selector) {
    const tokens = splitTop(selector.trim().replace(/\s*>\s*/g, ' > '), c => /\s/.test(c)).filter(Boolean);
    const parts = [];
    let combinator = ' ';
    tokens.forEach(token => {
        if (token === '>') { combinator = '>'; return; }
        parts.push({ compound: token, combinator });
        combinator = ' ';
    });
    return parts;
}

function matches(el, selector, scope) {
    return splitTop(selector, c => c === ',').some(one => complexMatches(el, parseComplex(one), scope));
}

function makeEvent(type, init) {
    const event = Object.assign({
        type, bubbles: true, defaultPrevented: false, propagationStopped: false, immediateStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        stopImmediatePropagation() { this.propagationStopped = true; this.immediateStopped = true; }
    }, init || {});
    return event;
}

function dispatch(target, event) {
    if (!event.preventDefault) event = makeEvent(event.type, event);
    event.target = target;
    const path = [];
    for (let n = target; n; n = n.parentNode) path.push(n);
    const doc = target.ownerDocument;
    if (target.isConnected) path.push(doc);
    const run = (node, capture) => {
        event.currentTarget = node;
        for (const l of node.listeners.slice()) {
            if (l.type !== event.type || (capture && !l.capture) || (!capture && l.capture && node !== target)) continue;
            l.fn.call(node, event);
            if (event.immediateStopped) return;
        }
    };
    for (let i = path.length - 1; i > 0 && !event.propagationStopped; i--) run(path[i], true);
    if (!event.propagationStopped) run(target, false);
    for (let i = 1; i < path.length && event.bubbles && !event.propagationStopped; i++) run(path[i], false);
    return !event.defaultPrevented;
}

function createDocument(html) {
    const doc = {
        nodeType: 9,
        listeners: [],
        focusLog: [],
        readyState: 'complete',
        createElement: tag => new Element(doc, tag),
        createTextNode: data => new Text(doc, data),
        getElementById: id => doc.documentElement.querySelector('#' + id),
        querySelector: selector => doc.documentElement.querySelector(selector),
        querySelectorAll: selector => doc.documentElement.querySelectorAll(selector),
        contains: node => doc.documentElement.contains(node),
        addEventListener(type, fn, options) {
            const capture = options === true || !!(options && options.capture);
            doc.listeners.push({ type, fn, capture });
        },
        removeEventListener(type, fn) { doc.listeners = doc.listeners.filter(l => l.type !== type || l.fn !== fn); }
    };
    doc.documentElement = new Element(doc, 'html');
    doc.body = new Element(doc, 'body');
    doc.documentElement.appendChild(doc.body);
    doc.activeElement = doc.body;
    if (html) doc.body.innerHTML = html;
    return doc;
}

module.exports = { createDocument, makeEvent, dispatch, Element };
