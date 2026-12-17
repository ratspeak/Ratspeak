// CSS sizes a box whose text wraps to its container, so a wrapped bubble would span the column.
// Fit each text to its widest line, with room for the time on the last line when it sits there.

var RS = window.RS || {};

(function() {
    function lineRight(lines, line) {
        var right = line.right;
        for (var i = 0; i < lines.length; i++) {
            if (lines[i].bottom > line.top && lines[i].top < line.bottom) right = Math.max(right, lines[i].right);
        }
        return right;
    }

    function fit(container) {
        if (!container || typeof document.createRange !== 'function') return;
        watch(container);
        var texts = Array.prototype.slice.call(container.querySelectorAll('.msg-text'));
        if (!texts.length) return;
        texts.forEach(function(text) { text.style.width = ''; });
        var metaOf = function(text) {
            var last = text.lastElementChild;
            return last && last.classList.contains('msg-meta') ? last : null;
        };
        var first = texts.map(metaOf).filter(Boolean)[0];
        var gap = first ? parseFloat(getComputedStyle(first).marginLeft) || 0 : 0;
        var widths = texts.map(function(text) {
            var meta = metaOf(text), range = document.createRange();
            range.selectNodeContents(text);
            if (meta) range.setEndBefore(meta);
            var lines = range.getClientRects();
            if (!lines.length) return 0;
            var box = text.getBoundingClientRect(), last = lines[lines.length - 1], widest = 0;
            if (meta) {
                var time = meta.getBoundingClientRect();
                widest = (time.top < last.bottom ? lineRight(lines, last) - box.left : 0) + gap + time.width;
            }
            for (var i = 0; i < lines.length; i++) widest = Math.max(widest, lines[i].right - box.left);
            widest = Math.ceil(widest);
            return widest < box.width - 1 ? widest : 0;
        });
        texts.forEach(function(text, i) { if (widths[i]) text.style.width = widths[i] + 'px'; });
    }

    // Refit when the column's width, the text size, the theme, or the loaded fonts change.
    function watch(container) {
        if (container._rsBubbleFit) return;
        var lastWidth = container.clientWidth, queued = false;
        function refit() {
            if (queued) return;
            queued = true;
            requestAnimationFrame(function() { queued = false; fit(container); });
        }
        container._rsBubbleFit = refit;
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(function() {
                if (container.clientWidth === lastWidth) return;
                lastWidth = container.clientWidth;
                refit();
            }).observe(container);
        }
        window.addEventListener('ratspeak-text-scale-changed', refit);
        window.addEventListener('ratspeak-theme-changed', refit);
        if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit);
    }

    RS.bubbleFit = { fit: fit };
})();
