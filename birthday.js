// Birthday together. One script for both pages:
//   together.html?c=<token>  friends add a photo and a few words
//   birthday.html?g=<token>  the birthday person opens the page on the day
// Everything from the server is shown with textContent, never innerHTML.
(function () {
  var config = window.KEEP_MEMO_INVITE_CONFIG || {};
  var PLAY = 'https://play.google.com/store/apps/details?id=com.cleversta.keepmemo' +
    '&referrer=utm_source%3Dkeepmemo_share%26utm_medium%3Dbirthday_page';
  var TOKEN = /^[A-Za-z0-9_-]{30,128}$/;
  var PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
  var MAX_PHOTO = 340000;

  function $(id) { return document.getElementById(id); }

  function rpc(name, body) {
    return fetch(config.supabaseUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { apikey: config.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (_) {}
        if (!response.ok) {
          throw new Error((data && (data.message || data.hint)) || 'Something went wrong');
        }
        return data;
      });
    });
  }

  function niceDate(iso) {
    var parts = String(iso || '').split('-');
    if (parts.length !== 3) return '';
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // A phone photo is several MB: draw it smaller and save it as a JPEG.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var tries = [[1280, 0.8], [1080, 0.72], [900, 0.65], [720, 0.6]];
        for (var i = 0; i < tries.length; i++) {
          var max = tries[i][0];
          var scale = Math.min(1, max / Math.max(img.width, img.height));
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          var data = canvas.toDataURL('image/jpeg', tries[i][1]);
          if (data.length <= MAX_PHOTO) return resolve(data);
        }
        reject(new Error('This photo is too big. Try another one.'));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('This file is not a photo we can use.'));
      };
      img.src = url;
    });
  }

  // The celebration from delight.js, when it has loaded.
  function burst() {
    if (window.keepmemoCelebrate) {
      try { window.keepmemoCelebrate('yes'); } catch (_) {}
    }
  }

  // ── together.html: add to the page ────────────────────────────────
  function addPage(token) {
    var status = $('status');
    var form = $('form');
    var photoInput = $('photoInput');
    var photoBox = $('photoBox');
    var photoData = null;

    function fail(message) {
      status.textContent = message;
      status.className = 'status error';
    }

    rpc('keepmemo_get_birthday_book', { p_contributor_token: token }).then(function (book) {
      $('loading').hidden = true;
      if (!book) return fail('This birthday page could not be found. Ask for the link again.');
      var first = String(book.person_name || '').split(' ')[0];
      $('title').textContent = 'Help make ' + first + '’s birthday page 🎂';
      var from = String(book.organizer_name || '').trim();
      $('lead').textContent = (from ? from + ' is collecting' : 'Friends are collecting') +
        ' photos and a few words for ' + first + '. On ' + niceDate(book.opens_on) +
        ', ' + first + ' opens one page with everything from everyone.';
      if (book.message) {
        $('message').textContent = '“' + book.message + '”';
        $('message').hidden = false;
      }
      if (!book.open) return fail('This birthday page is closed now. Thank you for thinking of ' + first + '.');
      form.hidden = false;
    }).catch(function () {
      $('loading').hidden = true;
      fail('Could not open the page. Check your internet and try again.');
    });

    photoInput.addEventListener('change', function () {
      var file = photoInput.files && photoInput.files[0];
      if (!file) return;
      status.textContent = 'Getting your photo ready…';
      status.className = 'status';
      shrink(file).then(function (data) {
        photoData = data;
        var img = document.createElement('img');
        img.alt = 'Your photo';
        img.src = data;
        photoBox.querySelector('span').hidden = true;
        var old = photoBox.querySelector('img');
        if (old) old.remove();
        photoBox.appendChild(img);
        status.textContent = '';
      }).catch(function (error) {
        photoData = null;
        fail(error.message);
      });
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var name = $('fromName').value.trim();
      var words = $('words').value.trim();
      if (!name) return fail('Add your name, so they know who it is from.');
      if (!words && !photoData) return fail('Add a photo or a few words.');
      if (photoData && !PHOTO.test(photoData)) return fail('This photo could not be used. Try another one.');
      var button = $('send');
      button.disabled = true;
      status.textContent = 'Adding…';
      status.className = 'status';
      rpc('keepmemo_add_birthday_entry', {
        p_contributor_token: token,
        p_entry_id: uuid(),
        p_from_name: name,
        p_words: words,
        p_photo: photoData
      }).then(function () {
        form.hidden = true;
        $('done').hidden = false;
        status.textContent = '';
        burst();
      }).catch(function (error) {
        button.disabled = false;
        fail(error.message || 'Could not add it. Try again.');
      });
    });

    $('again').addEventListener('click', function () {
      $('words').value = '';
      photoData = null;
      photoInput.value = '';
      var img = photoBox.querySelector('img');
      if (img) img.remove();
      photoBox.querySelector('span').hidden = false;
      $('send').disabled = false;
      $('done').hidden = true;
      form.hidden = false;
    });
  }

  // ── birthday.html: the gift ───────────────────────────────────────
  function giftPage(token) {
    var status = $('status');
    rpc('keepmemo_get_birthday_gift', { p_gift_token: token }).then(function (gift) {
      $('loading').hidden = true;
      if (!gift) {
        status.textContent = 'This birthday page could not be found.';
        status.className = 'status error';
        return;
      }
      var first = String(gift.person_name || '').split(' ')[0];
      if (!gift.ready) {
        $('title').textContent = 'A surprise is waiting for you, ' + first + ' 🎁';
        $('lead').textContent = 'Come back on ' + niceDate(gift.opens_on) + ' to open it.';
        return;
      }
      $('title').textContent = 'Happy birthday, ' + first + ' 🎂';
      var entries = Array.isArray(gift.entries) ? gift.entries : [];
      $('lead').textContent = entries.length === 1
        ? 'Someone who loves you kept this for you.'
        : entries.length + ' people who love you kept these for you.';
      if (gift.message) {
        $('message').textContent = '“' + gift.message + '”' +
          (gift.organizer_name ? ' — ' + gift.organizer_name : '');
        $('message').hidden = false;
      }
      var wall = $('wall');
      entries.forEach(function (entry) {
        var card = document.createElement('figure');
        card.className = 'bt-print';
        if (entry.photo && PHOTO.test(entry.photo)) {
          var img = document.createElement('img');
          img.alt = 'A photo from ' + (entry.from_name || 'a friend');
          img.loading = 'lazy';
          img.src = entry.photo;
          card.appendChild(img);
        }
        if (entry.words) {
          var p = document.createElement('p');
          p.textContent = entry.words;
          card.appendChild(p);
        }
        var from = document.createElement('p');
        from.className = 'bt-from';
        from.textContent = '— ' + (entry.from_name || 'a friend');
        card.appendChild(from);
        wall.appendChild(card);
      });
      wall.hidden = false;
      $('after').hidden = false;
      burst();
    }).catch(function () {
      $('loading').hidden = true;
      status.textContent = 'Could not open the page. Check your internet and try again.';
      status.className = 'status error';
    });
  }

  var params = new URLSearchParams(location.search);
  var get = $('get');
  if (get) get.href = PLAY;
  var add = params.get('c');
  var gift = params.get('g');
  if ($('form')) {
    if (!add || !TOKEN.test(add)) {
      $('loading').hidden = true;
      $('status').textContent = 'This link is incomplete. Ask for it again.';
      $('status').className = 'status error';
    } else {
      addPage(add);
    }
  } else if ($('wall')) {
    if (!gift || !TOKEN.test(gift)) {
      $('loading').hidden = true;
      $('status').textContent = 'This link is incomplete. Ask for it again.';
      $('status').className = 'status error';
    } else {
      giftPage(gift);
    }
  }
})();
