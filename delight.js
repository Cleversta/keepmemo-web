// Shared playful touches for the invitation pages. Does nothing when the
// visitor asks for reduced motion.
(function () {
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function petals() {
    var box = document.createElement('div');
    box.className = 'petals';
    box.setAttribute('aria-hidden', 'true');
    var colours = ['#c9d8f7', '#f7c9de', '#dfe9fb', '#fde9a9', '#fbdcea'];
    for (var i = 0; i < 14; i++) {
      var p = document.createElement('span');
      p.className = 'petal';
      p.style.left = (Math.random() * 100) + '%';
      p.style.setProperty('--c', colours[i % colours.length]);
      p.style.setProperty('--d', (11 + Math.random() * 9).toFixed(1) + 's');
      p.style.setProperty('--delay', (-Math.random() * 18).toFixed(1) + 's');
      p.style.scale = (0.6 + Math.random() * 0.8).toFixed(2);
      box.appendChild(p);
    }
    document.body.insertBefore(box, document.body.firstChild);
  }

  // Emoji that fly up and out from [x, y].
  function burst(x, y, emoji, count, spread) {
    if (still || !document.body.animate) return;
    for (var i = 0; i < count; i++) {
      var b = document.createElement('span');
      b.className = 'burst';
      b.textContent = emoji[Math.floor(Math.random() * emoji.length)];
      b.style.left = x + 'px';
      b.style.top = y + 'px';
      document.body.appendChild(b);
      var dx = (Math.random() - 0.5) * spread;
      var dy = -(80 + Math.random() * spread * 0.9);
      var turn = dx / 3;
      var size = 0.8 + Math.random() * 0.7;
      b.animate([
        { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
        { transform: 'translate(calc(-50% + ' + dx * 0.45 + 'px), calc(-50% + ' + dy * 0.55 + 'px)) scale(' + size + ') rotate(' + turn / 2 + 'deg)', opacity: 1, offset: 0.35 },
        { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + (dy + 120) + 'px)) scale(' + size * 0.9 + ') rotate(' + turn + 'deg)', opacity: 0 }
      ], { duration: 1500 + Math.random() * 900, delay: Math.random() * 250, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' })
        .onfinish = (function (el) { return function () { el.remove(); }; })(b);
    }
  }

  function burstFrom(el, emoji, count, spread) {
    var r = el.getBoundingClientRect();
    burst(r.left + r.width / 2, r.top + r.height / 2, emoji, count, spread);
  }

  // A happy reply: hearts and flowers from the middle of the card.
  window.keepmemoCelebrate = function (kind) {
    var card = document.querySelector('.invitation') || document.body;
    if (kind === 'yes') {
      burstFrom(card, ['🥰', '💐', '💖', '🎉', '✨', '🌹', '💌', '🥂'], 34, 420);
      setTimeout(function () { burstFrom(card, ['💖', '✨', '🌸'], 16, 300); }, 650);
    } else {
      burstFrom(card, ['🌷', '🌿'], 8, 180);
    }
  };

  // Buttons marked data-burst send up a few emoji when touched.
  function wireButtons() {
    var buttons = document.querySelectorAll('[data-burst]');
    for (var i = 0; i < buttons.length; i++) {
      (function (el) {
        var last = 0;
        var emoji = (el.getAttribute('data-burst') || '✨💌🌼').match(/\p{Extended_Pictographic}️?/gu) || ['✨'];
        function go() { var now = Date.now(); if (now - last > 1200) { last = now; burstFrom(el, emoji, 10, 160); } }
        el.addEventListener('pointerenter', go);
        el.addEventListener('pointerdown', go);
      })(buttons[i]);
    }
  }

  function start() {
    if (!still) petals();
    wireButtons();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
