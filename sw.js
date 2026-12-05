/* =============================================================================
   App AGP — service worker  (AGP-51 : base locale permanente)
   -----------------------------------------------------------------------------
   Permet d'ouvrir l'application SANS Internet : la page, le SDK Firebase et
   les bibliotheques (Tailwind, jsPDF, Chart.js) sont gardes sur l'appareil.
   - page (index.html) : reseau d'abord, copie de l'appareil si le reseau ne
     repond pas en 3,5 s ou s'il n'y a pas d'Internet ;
   - bibliotheques et polices : copie de l'appareil d'abord ;
   - base de donnees Firebase : jamais interceptee.
   A placer a cote d'index.html. Changer VERSION a chaque livraison.
   ============================================================================= */
var VERSION = 'agp-v72-20261205-videos-voix-horsligne';
var COQUILLE = ['./', './index.html', './manifest.json', './anglais.html', './autoecole.html', './arabe.html', './ia.html', './maintenance.html'];
var EXTERNES = [
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js',
  'https://cdn.tailwindcss.com',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js'
];
var DELAI_RESEAU = 8000;

function garder(c, u){
  var externe = /^https?:/.test(u);
  return fetch(new Request(u, externe ? { mode: 'cors', credentials: 'omit' } : { cache: 'reload' }))
    .then(function(r){ if (r && (r.ok || r.type === 'opaque')) return c.put(u, r); throw new Error('reponse ' + (r && r.status)); })
    .catch(function(){
      if (!externe) return;
      /* serveur sans en-tetes CORS : copie opaque, suffisante pour un <script> */
      return fetch(new Request(u, { mode: 'no-cors' })).then(function(r){ return c.put(u, r); }).catch(function(){});
    });
}
self.addEventListener('install', function(ev){
  ev.waitUntil(caches.open(VERSION).then(function(c){
    return Promise.all(COQUILLE.concat(EXTERNES).map(function(u){ return garder(c, u); }));
  }));
});
self.addEventListener('activate', function(ev){
  ev.waitUntil(caches.keys().then(function(noms){
    return Promise.all(noms.map(function(n){ if (n !== VERSION && /^agp/i.test(n)) return caches.delete(n); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener('message', function(ev){
  if (ev.data && ev.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/* AGP-72 : cache des medias (voix des lecons, videos) : garde entre les versions */
var MEDIAS = 'elmedias-v1';
/* lecture par morceaux (en-tete Range) d'un media garde sur l'appareil */
function morceau(req, r){
  var rg = req.headers.get('range');
  if (!rg || r.type === 'opaque') return r;
  var m = /bytes=(\d*)-(\d*)/.exec(rg); if (!m) return r;
  return r.blob().then(function(b){
    var n = b.size, d = m[1] === '' ? Math.max(0, n - (+m[2] || 0)) : +m[1], f = m[2] === '' || m[1] === '' ? n - 1 : Math.min(+m[2], n - 1);
    if (d >= n) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + n } });
    return new Response(b.slice(d, f + 1), { status: 206, statusText: 'Partial Content', headers: { 'Content-Type': r.headers.get('Content-Type') || b.type || 'application/octet-stream', 'Content-Range': 'bytes ' + d + '-' + f + '/' + n, 'Content-Length': String(f - d + 1), 'Accept-Ranges': 'bytes' } });
  });
}
function estBaseDeDonnees(url){
  return /firebaseio\.com|firebasedatabase\.app|identitytoolkit|securetoken/.test(url.hostname);
}
function mettreEnCache(req, rep){
  if (!rep || !(rep.ok || rep.type === 'opaque')) return;
  var copie = rep.clone();
  caches.open(VERSION).then(function(c){ c.put(req, copie); }).catch(function(){});
}
self.addEventListener('fetch', function(ev){
  var req = ev.request;
  if (req.method !== 'GET') return;
  var url;
  try{ url = new URL(req.url); }catch(e){ return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (estBaseDeDonnees(url)) return;
  var memeOrigine = url.origin === self.location.origin;
  /* AGP-72 : voix des lecons, videos de demonstration et videos du centre gardees sur l'appareil */
  var estMedia = (memeOrigine && /\/(voix|medias)\//.test(url.pathname)) || /\.(mp3|mp4|m4a|webm|ogg|oga|wav)$/i.test(url.pathname);
  if (estMedia){
    ev.respondWith(caches.open(MEDIAS).then(function(c){
      return c.match(req.url, { ignoreSearch: true }).then(function(r){
        if (r) return morceau(req, r);
        return fetch(memeOrigine ? req.url : req).then(function(rep){
          if (memeOrigine && rep && rep.ok && rep.status === 200 && !req.headers.get('range')) c.put(req.url, rep.clone()).catch(function(){});
          return rep;
        });
      });
    }));
    return;
  }
  /* AGP-69 : autre page HTML du dossier (sites des eleves) : reseau d'abord, copie sous son propre nom */
  if (memeOrigine && /\.html$/i.test(url.pathname) && !/\/index\.html$/i.test(url.pathname)){
    var nomPage = './' + url.pathname.split('/').pop();
    ev.respondWith(new Promise(function(resoudre){
      var fini = false;
      function copie(){ return caches.match(nomPage); }
      var minuteur = setTimeout(function(){ copie().then(function(r){ if (r && !fini){ fini = true; resoudre(r); } }); }, 6000);
      var tache = fetch(req).then(function(rep){
        clearTimeout(minuteur);
        var p = (rep && rep.ok) ? caches.open(VERSION).then(function(x){ return x.put(nomPage, rep.clone()); }) : Promise.resolve();
        if (!fini){ fini = true; resoudre(rep); }
        return p;
      }).catch(function(){
        clearTimeout(minuteur);
        return copie().then(function(r){ if (fini) return; fini = true; resoudre(r || new Response('<h3 style="font-family:sans-serif;padding:20px">Espace élèves : ouvrez-le une première fois avec Internet sur cet appareil ; ensuite il s\'ouvrira même sans réseau.</h3>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })); });
      });
      ev.waitUntil(tache.catch(function(){}));
    }));
    return;
  }
  var estPage = req.mode === 'navigate' || (memeOrigine && /\/(index\.html)?$/.test(url.pathname));

  if (estPage){
    ev.respondWith(new Promise(function(resoudre){
      var fini = false;
      function depuisCache(){ return caches.match('./index.html').then(function(r){ return r || caches.match(req, { ignoreSearch: true }); }); }
      var minuteur = setTimeout(function(){
        depuisCache().then(function(r){ if (r && !fini){ fini = true; resoudre(r); } });
      }, DELAI_RESEAU);
      var tache = fetch(req).then(function(rep){
        clearTimeout(minuteur);
        var copie = (rep && rep.ok) ? rep.clone() : null;
        var enCache = copie ? caches.open(VERSION).then(function(x){ return x.put('./index.html', copie); }) : Promise.resolve();
        if (!fini){ fini = true; resoudre(rep); return enCache; }
        /* la copie de l'appareil a ete servie : la nouvelle page est gardee et la page ouverte est prevenue */
        return enCache.then(function(){ if (!copie) return rep.text(); return rep.text(); }).then(function(t){
          var m = String(t || '').match(/AGP_VERSION_PAGE\s*=\s*'([^']*)'/); if (!m) return;
          return self.clients.matchAll({ type: 'window' }).then(function(L){ L.forEach(function(cl){ try{ cl.postMessage({ type: 'AGP_PAGE_NOUVELLE', version: m[1] }); }catch(e){} }); });
        });
      }).catch(function(){
        clearTimeout(minuteur);
        depuisCache().then(function(r){
          if (fini) return;
          fini = true;
          resoudre(r || new Response('<h3 style="font-family:sans-serif">App AGP : hors ligne et page non encore copiée sur cet appareil. Ouvrez l\'application une fois avec Internet.</h3>',
                                     { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
        });
      });
      ev.waitUntil(tache.catch(function(){}));
    }));
    return;
  }
  if (/gstatic\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|tailwindcss\.com|fonts\.googleapis\.com/.test(url.hostname)){
    ev.respondWith(caches.match(req, { ignoreVary: true }).then(function(r){
      return r || caches.match(req.url).then(function(r2){
        return r2 || fetch(req).then(function(rep){ mettreEnCache(req, rep); return rep; });
      });
    }));
    return;
  }
  if (memeOrigine){
    ev.respondWith(caches.match(req, { ignoreSearch: true }).then(function(r){
      var reseau = fetch(req).then(function(rep){ mettreEnCache(req, rep); return rep; }).catch(function(){ return r; });
      return r || reseau;
    }));
  }
});
