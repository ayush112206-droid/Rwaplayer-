const express = require('express');
const axios = require('axios');
const cors = require('cors');
const app = express();

app.use(cors());
const PORT = process.env.PORT || 3000;

// Proxy for .m3u8 playlists
app.get('/proxy', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { url } = req.query;
  if (!url) return res.status(400).send('Missing url parameter');

  try {
    const response = await axios.get(url, {
      headers: {
        "accept": "*/*",
        "Referer": "https://appx-play.akamai.net.in/"
      }
    });

    const base = url.substring(0, url.lastIndexOf('/') + 1);
    const playlist = response.data.replace(
      /^(?!#)([^\r\n]+)$/gm,
      (line) => {
        if (line.startsWith('http') || line.startsWith('#')) return line;
        return `/segment?base=${encodeURIComponent(base)}&file=${encodeURIComponent(line)}`;
      }
    );

    res.setHeader('content-type', 'application/vnd.apple.mpegurl');
    res.send(playlist);
  } catch (err) {
    console.error('Error fetching playlist:', err.message);
    res.status(500).send('Proxy error: ' + err.message);
  }
});

// Proxy for .ts segments
app.get('/segment', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { base, file } = req.query;
  if (!base || !file) return res.status(400).send('Missing base or file parameter');

  const segmentUrl = base + file;
  try {
    const response = await axios.get(segmentUrl, {
      headers: {
        "accept": "*/*",
        "Referer": "https://appx-play.akamai.net.in/"
      },
      responseType: 'stream'
    });

    res.status(response.status);
    for (const [key, value] of Object.entries(response.headers)) {
      res.setHeader(key, value);
    }
    response.data.pipe(res);
  } catch (err) {
    console.error('Error fetching segment:', err.message);
    res.status(500).send('Proxy error: ' + err.message);
  }
});


// -------------------- PDF VIEWER ROUTE --------------------
// Works like Chrome's PDF viewer with same referer/headers & Range support
app.get('/pdf', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  const { url } = req.query;
  if (!url) return res.status(400).send('Missing url parameter');

  try {
    // Forward required headers
    const forwardHeaders = {
      accept: req.headers.accept || 'application/pdf,application/octet-stream,*/*',
      referer: 'https://appx-play.akamai.net.in/', // same as your other proxy routes
      'user-agent': req.headers['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    };

    // Pass through Range header for partial content support
    if (req.headers.range) {
      forwardHeaders.Range = req.headers.range;
    }

    // Fetch from upstream
    const upstream = await axios.get(url, {
      headers: forwardHeaders,
      responseType: 'stream',
      validateStatus: status => status < 400
    });

    // Set status and propagate important headers
    res.status(upstream.status);

    const incomingHeaders = upstream.headers || {};
    res.setHeader('content-type', incomingHeaders['content-type'] || 'application/pdf');
    if (incomingHeaders['content-length']) res.setHeader('content-length', incomingHeaders['content-length']);
    if (incomingHeaders['accept-ranges']) res.setHeader('accept-ranges', incomingHeaders['accept-ranges']);
    if (incomingHeaders['content-range']) res.setHeader('content-range', incomingHeaders['content-range']);
    if (incomingHeaders['last-modified']) res.setHeader('last-modified', incomingHeaders['last-modified']);
    if (incomingHeaders['etag']) res.setHeader('etag', incomingHeaders['etag']);

    // Force inline display in browser PDF viewer
    res.setHeader('content-disposition', 'inline; filename="document.pdf"');

    // Pipe the data to the response
    upstream.data.pipe(res);
  } catch (err) {
    console.error('Error fetching PDF:', err.message || err);
    if (err.response && err.response.data) {
      res.status(err.response.status || 500).type('text').send(`Upstream error fetching PDF`);
    } else {
      res.status(500).send('Proxy error: ' + (err.message || 'unknown error'));
    }
  }
});
// -----------------------------------------------------------


// -------------------- ADVANCED PDF VIEWER ROUTE (FIXED HEADERS) --------------------
app.get('/pdf-viewer', async (req, res) => {
  const { url, dl = '0' } = req.query;
  if (!url) return res.status(400).send('Missing url parameter');

  try {
    // If direct download is requested
    if (dl === '1') {
      const upstream = await axios.get(url, {
        headers: {
          referer: 'https://appx-play.akamai.net.in/',
          'user-agent': req.headers['user-agent'] || 'Mozilla/5.0'
        },
        responseType: 'stream'
      });

      res.setHeader('content-type', upstream.headers['content-type'] || 'application/pdf');
      res.setHeader('content-disposition', `attachment; filename="document_${Date.now()}.pdf"`);
      upstream.data.pipe(res);
      return;
    }

    // Encode URL for safe embedding in HTML/JS
    const encodedUrl = encodeURIComponent(url);
    
    // Serve the HTML viewer with high-quality rendering
    const viewerHTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Mr. Kagra x RWA</title>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; background-color: #525659; height: 100vh; display: flex; flex-direction: column; }
    .toolbar { background: #323639; color: white; padding: 8px; display: flex; align-items: center; gap: 10px; box-shadow: 0 2px 5px rgba(0,0,0,0.3); }
    .toolbar button { background: #4a4e52; border: none; color: white; padding: 5px 10px; border-radius: 3px; cursor: pointer; transition: background 0.2s; }
    .toolbar button:hover { background: #5a5e62; }
    .toolbar button:disabled { opacity: 0.5; cursor: not-allowed; }
    .toolbar .spacer { flex-grow: 1; }
    .toolbar .page-info { font-size: 14px; margin: 0 10px; }
    .toolbar .download-btn { background: #2a5885; }
    .toolbar .download-btn:hover { background: #3a6895; }
    .viewer-container { flex: 1; overflow: auto; position: relative; background-color: #525659; }
    #pdf-viewer { display: block; margin: 0 auto; max-width: 100%; width: 100%; height: auto; box-shadow: 0 0 10px rgba(0,0,0,0.5); }
    .loading { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: white; }
    .zoom-controls { display: flex; align-items: center; gap: 5px; }
    .zoom-controls button { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; }
    .search-container { display: flex; align-items: center; gap: 5px; margin-left: 10px; }
    .search-container input { padding: 5px; border-radius: 3px; border: none; }
    .search-matches { font-size: 13px; margin-right: 5px; }
    @media (max-width: 768px) {
      .toolbar { flex-wrap: wrap; padding: 5px; }
      .search-container { order: 1; width: 100%; margin: 5px 0 0 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button id="prev-page" title="Previous Page"><i class="fas fa-arrow-left"></i></button>
    <button id="next-page" title="Next Page"><i class="fas fa-arrow-right"></i></button>
    <span class="page-info">Page <span id="page-num">1</span> of <span id="page-count">0</span></span>
    
    <div class="zoom-controls">
      <button id="zoom-out" title="Zoom Out"><i class="fas fa-search-minus"></i></button>
      <button id="zoom-reset" title="Reset Zoom">100%</button>
      <button id="zoom-in" title="Zoom In"><i class="fas fa-search-plus"></i></button>
    </div>
    
    <div class="spacer"></div>
    
    <div class="search-container">
      <input type="text" id="search-input" placeholder="Search..." />
      <button id="search-prev" title="Previous Match"><i class="fas fa-chevron-up"></i></button>
      <button id="search-next" title="Next Match"><i class="fas fa-chevron-down"></i></button>
      <span class="search-matches" id="search-matches"></span>
    </div>
    
    <button class="download-btn" id="download" title="Download PDF"><i class="fas fa-download"></i></button>
  </div>
  
  <div class="viewer-container">
    <div class="loading">Loading PDF...</div>
    <canvas id="pdf-viewer"></canvas>
  </div>

  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js"></script>
  <script>
    // Set PDF.js worker path
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
    
    // PDF viewer state
    let pdfDoc = null,
        pageNum = 1,
        pageRendering = false,
        pageNumPending = null,
        scale = 1.0,
        canvas = document.getElementById('pdf-viewer'),
        ctx = canvas.getContext('2d'),
        searchText = '',
        searchMatches = [],
        currentMatch = 0;
    
    // Custom PDF loader to add referer headers
    class CustomPDFLoader {
      constructor(url) {
        this.url = url;
      }
      
      async getRange(begin, end) {
        const response = await fetch('/pdf?url=' + encodeURIComponent(this.url), {
          headers: {
            'Range': 'bytes=' + begin + '-' + (end - 1),
            'Referer': 'https://appx-play.akamai.net.in/'
          }
        });
        
        if (!response.ok) {
          throw new Error('HTTP ' + response.status + ' loading PDF');
        }
        
        return new Uint8Array(await response.arrayBuffer());
      }
      
      async getData() {
        const response = await fetch('/pdf?url=' + encodeURIComponent(this.url), {
          headers: {
            'Referer': 'https://appx-play.akamai.net.in/'
          }
        });
        
        if (!response.ok) {
          throw new Error('HTTP ' + response.status + ' loading PDF');
        }
        
        return new Uint8Array(await response.arrayBuffer());
      }
    }
    
    // Initialize the viewer
    function initPDFViewer() {
      const pdfUrl = decodeURIComponent("${encodedUrl}");
      
      // Use our custom loader for proper headers
      const customLoader = new CustomPDFLoader(pdfUrl);
      
      const loadingTask = pdfjsLib.getDocument({
        url: '/pdf?url=' + encodeURIComponent(pdfUrl),
        withCredentials: false,
        httpHeaders: { 
          'Referer': 'https://appx-play.akamai.net.in/',
          'User-Agent': navigator.userAgent
        },
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.4.120/cmaps/',
        cMapPacked: true
      });
      
      loadingTask.promise.then(function(pdf) {
        pdfDoc = pdf;
        document.getElementById('page-count').textContent = pdf.numPages;
        
        // Initial page render
        renderPage(pageNum);
        
        // Handle window resize
        window.addEventListener('resize', function() {
          if (pdfDoc && !pageRendering) {
            renderPage(pageNum);
          }
        });
      }).catch(function(err) {
        console.error('PDF loading error:', err);
        document.querySelector('.loading').textContent = 'Error loading PDF. ' + (err.message || 'Please check the PDF URL');
        
        // Fallback: try direct URL with referer header
        setTimeout(() => {
          document.querySelector('.loading').textContent = 'Trying alternative method...';
          const fallbackTask = pdfjsLib.getDocument({
            url: pdfUrl,
            httpHeaders: { 
              'Referer': 'https://appx-play.akamai.net.in/',
              'User-Agent': navigator.userAgent
            }
          });
          
          fallbackTask.promise.then(function(pdf) {
            pdfDoc = pdf;
            document.getElementById('page-count').textContent = pdf.numPages;
            renderPage(pageNum);
          }).catch(function(fallbackErr) {
            document.querySelector('.loading').textContent = 'Failed to load PDF: ' + (fallbackErr.message || 'Unknown error');
          });
        }, 1000);
      });
    }
    
    // Render a page with high quality
    function renderPage(num) {
      pageRendering = true;
      document.querySelector('.loading').style.display = 'block';
      
      // Get device pixel ratio for crisp rendering
      const dpr = window.devicePixelRatio || 1;
      const container = canvas.parentElement;
      
      pdfDoc.getPage(num).then(function(page) {
        // Get viewport at default scale to calculate proper scaling
        const viewport = page.getViewport({ scale: 1.0 });
        
        // Calculate optimal scale to fit width while maintaining aspect ratio
        const containerWidth = container.clientWidth;
        const containerHeight = container.clientHeight;
        const pageAspectRatio = viewport.width / viewport.height;
        
        // Calculate the display dimensions
        let displayWidth = containerWidth;
        let displayHeight = containerWidth / pageAspectRatio;
        
        // If height exceeds container, scale down
        if (displayHeight > containerHeight) {
          displayHeight = containerHeight;
          displayWidth = containerHeight * pageAspectRatio;
        }
        
        // Calculate the scale needed to fit the page width
        scale = displayWidth / viewport.width;
        
        // Set canvas display dimensions
        canvas.style.width = displayWidth + 'px';
        canvas.style.height = displayHeight + 'px';
        
        // Set canvas rendering dimensions (actual pixels)
        canvas.width = Math.floor(displayWidth * dpr);
        canvas.height = Math.floor(displayHeight * dpr);
        
        // Get viewport with calculated scale and DPR
        const scaledViewport = page.getViewport({ 
          scale: scale * dpr,
          offsetX: 0,
          offsetY: 0,
          dontFlip: false
        });
        
        const renderContext = {
          canvasContext: ctx,
          viewport: scaledViewport
        };
        
        // Clear canvas and render
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        
        const renderTask = page.render(renderContext);
        
        renderTask.promise.then(function() {
          pageRendering = false;
          document.querySelector('.loading').style.display = 'none';
          
          if (pageNumPending !== null) {
            renderPage(pageNumPending);
            pageNumPending = null;
          }
        });
      }).catch(function(err) {
        console.error('Page rendering error:', err);
        document.querySelector('.loading').textContent = 'Error rendering page. ' + (err.message || '');
      });
      
      document.getElementById('page-num').textContent = num;
    }

    // Queue page rendering
    function queueRenderPage(num) {
      if (pageRendering) {
        pageNumPending = num;
      } else {
        renderPage(num);
      }
    }
    
    // Navigation functions
    function prevPage() {
      if (pageNum <= 1) return;
      pageNum--;
      queueRenderPage(pageNum);
    }
    
    function nextPage() {
      if (pageNum >= pdfDoc.numPages) return;
      pageNum++;
      queueRenderPage(pageNum);
    }
    
    // Zoom functions with limits
    function zoomIn() {
      scale = Math.min(scale * 1.1, 3.0); // Max zoom 300%
      queueRenderPage(pageNum);
    }
    
    function zoomOut() {
      scale = Math.max(scale / 1.1, 0.5); // Min zoom 50%
      queueRenderPage(pageNum);
    }
    
    function zoomReset() {
      // Reset to fit page width
      scale = 1.0;
      queueRenderPage(pageNum);
    }
    
    // Event listeners
    document.getElementById('prev-page').addEventListener('click', prevPage);
    document.getElementById('next-page').addEventListener('click', nextPage);
    document.getElementById('zoom-in').addEventListener('click', zoomIn);
    document.getElementById('zoom-out').addEventListener('click', zoomOut);
    document.getElementById('zoom-reset').addEventListener('click', zoomReset);
    document.getElementById('download').addEventListener('click', function() {
      window.location.href = window.location.pathname + '?url=${encodedUrl}&dl=1';
    });
    
    // Initialize on load
    window.addEventListener('load', initPDFViewer);
  </script>
</body>
</html>`;

    res.setHeader('content-type', 'text/html');
    res.send(viewerHTML);
  } catch (err) {
    console.error('Error in PDF viewer:', err);
    const encodedUrl = encodeURIComponent(req.query.url || '');
    res.status(500).send(`
      <html><body style="background:#525659;color:white;padding:20px;font-family:Arial">
        <h1>Error loading PDF viewer</h1>
        <p>${err.message || 'Unknown error'}</p>
        <p>You can try to <a href="/pdf?url=${encodedUrl}" style="color:lightblue">view the PDF directly</a> or 
        <a href="/pdf-viewer?url=${encodedUrl}&dl=1" style="color:lightblue">download it</a>.</p>
      </body></html>
    `);
  }
});


// Player endpoint with all features

// ==================== GOD LEVEL PLAYER V9.1 ====================
app.get('/player', (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).send(`<html><body style="background:#000;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;"><h2>❌ Missing URL parameter</h2></body></html>`);
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<title>RWA Player</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
:root{
  --p:#6c63ff;--p2:#a78bfa;--red:#ff4757;--green:#2ed573;
  --gold:#ffd700;--bg:#000;--ctrl-bg:rgba(0,0,0,.55);
  --ctrl-r:50px;
}
html,body{width:100%;height:100%;background:#000;overflow:hidden;font-family:'Segoe UI',system-ui,sans-serif;color:#fff}

/* ── CONTAINER ── */
#wrap{position:fixed;inset:0;background:#000;display:flex;align-items:center;justify-content:center}
#vid{width:100%;height:100%;object-fit:contain;display:block}

/* ── LOADING ── */
#ld{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;z-index:30;background:rgba(0,0,0,.7);pointer-events:none}
.spin-ring{width:52px;height:52px;border:4px solid rgba(108,99,255,.2);border-top:4px solid var(--p);border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
#ld p{font-size:13px;color:#aaa;letter-spacing:.12em;font-weight:600}

/* ── GRADIENT OVERLAY ── */
#overlay-top{position:absolute;top:0;left:0;right:0;height:100px;background:linear-gradient(to bottom,rgba(0,0,0,.75),transparent);pointer-events:none;z-index:4;transition:opacity .35s}
#overlay-bot{position:absolute;bottom:0;left:0;right:0;height:140px;background:linear-gradient(to top,rgba(0,0,0,.85),transparent);pointer-events:none;z-index:4;transition:opacity .35s}
.ov-hidden{opacity:0!important}

/* ── TITLE BAR ── */
#topbar{position:absolute;top:0;left:0;right:0;padding:14px 16px 0;z-index:10;display:flex;align-items:center;gap:10px;transition:opacity .35s}
.tb-logo{font-size:11px;font-weight:900;letter-spacing:.18em;background:linear-gradient(90deg,var(--p),var(--p2));-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.tb-dot{width:6px;height:6px;border-radius:50%;background:var(--red);animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.7)}}
#tb-title{font-size:12px;color:#ccc;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}
#speed-badge{font-size:10px;font-weight:900;background:var(--p);color:#fff;padding:3px 8px;border-radius:20px;font-family:monospace;flex-shrink:0;transition:all .2s}

/* ── CONTROLS WRAPPER ── */
#ctrl{position:absolute;bottom:0;left:0;right:0;z-index:10;padding:0 14px 14px;transition:opacity .35s}
.ctrl-hidden{opacity:0!important;pointer-events:none!important}

/* ── SEEKBAR ── */
#seek-wrap{position:relative;height:28px;display:flex;align-items:center;cursor:pointer;margin-bottom:6px;padding:0 2px}
#seek-track{position:absolute;left:0;right:0;height:4px;background:rgba(255,255,255,.15);border-radius:3px;overflow:hidden}
#seek-buf{position:absolute;left:0;height:100%;background:rgba(255,255,255,.28);border-radius:3px;width:0;transition:width .4s ease}
#seek-prog{position:absolute;left:0;height:100%;background:linear-gradient(90deg,var(--p),var(--p2));border-radius:3px;width:0}
#seek-thumb{position:absolute;top:50%;width:14px;height:14px;border-radius:50%;background:#fff;border:2.5px solid var(--p);box-shadow:0 0 8px rgba(108,99,255,.7);transform:translate(-50%,-50%);left:0;transition:transform .15s,box-shadow .15s;z-index:2;pointer-events:none}
#seek-wrap:hover #seek-thumb,#seek-wrap.dragging #seek-thumb{transform:translate(-50%,-50%) scale(1.4);box-shadow:0 0 14px rgba(108,99,255,.9)}
#seek-wrap:hover #seek-track,#seek-wrap.dragging #seek-track{height:6px}

/* Tooltip */
#seek-tip{position:absolute;bottom:32px;transform:translateX(-50%);background:rgba(15,15,15,.9);border:1px solid rgba(255,255,255,.12);color:#fff;font-size:11px;padding:4px 9px;border-radius:8px;pointer-events:none;white-space:nowrap;opacity:0;transition:opacity .15s;font-family:monospace;font-weight:700}
#seek-wrap:hover #seek-tip{opacity:1}

/* ── MAIN CONTROL ROW ── */
#cbar{display:flex;align-items:center;justify-content:space-between;gap:6px}
.c-left,.c-right{display:flex;align-items:center;gap:4px}
.c-mid{display:flex;align-items:center;gap:6px;flex:1;justify-content:center}

/* ── ICON BUTTONS ── */
.cb{width:36px;height:36px;border-radius:50%;border:none;background:var(--ctrl-bg);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .18s,transform .12s;flex-shrink:0;position:relative;overflow:hidden;backdrop-filter:blur(4px)}
.cb:active{transform:scale(.88)}
.cb:hover{background:rgba(108,99,255,.28)}
.cb svg{width:18px;height:18px;fill:currentColor;flex-shrink:0}
.cb.active{background:rgba(108,99,255,.35);color:var(--p2)}

/* Play button larger */
#play-cb{width:48px;height:48px;background:linear-gradient(135deg,var(--p),#8b5cf6);box-shadow:0 0 18px rgba(108,99,255,.5)}
#play-cb svg{width:22px;height:22px}
#play-cb:hover{background:linear-gradient(135deg,#7c73ff,#9d6ffd)}

/* ── TIME ── */
#time-txt{font-size:11px;color:#e0e0e0;font-family:'JetBrains Mono',monospace;white-space:nowrap;letter-spacing:.03em;padding:0 4px}

/* ── VOLUME ── */
.vol-wrap{display:flex;align-items:center;gap:5px}
#vol-range{-webkit-appearance:none;appearance:none;width:64px;height:3px;border-radius:2px;background:rgba(255,255,255,.2);outline:none;cursor:pointer}
#vol-range::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid var(--p2);box-shadow:0 0 4px rgba(108,99,255,.6);cursor:pointer}
#vol-range::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid var(--p2);cursor:pointer}

/* ── SPEED PICKER PANEL ── */
#speed-panel{position:absolute;bottom:70px;right:14px;background:rgba(10,10,18,.96);border:1px solid rgba(108,99,255,.25);border-radius:16px;padding:8px 6px;display:none;flex-direction:column;gap:3px;z-index:20;min-width:88px;box-shadow:0 8px 32px rgba(0,0,0,.7);backdrop-filter:blur(16px)}
#speed-panel.open{display:flex}
.sp-item{padding:9px 14px;border-radius:10px;font-size:13px;font-weight:700;color:#bbb;cursor:pointer;text-align:center;transition:all .15s;font-family:monospace}
.sp-item:hover{background:rgba(108,99,255,.2);color:#fff}
.sp-item.on{background:linear-gradient(90deg,var(--p),#8b5cf6);color:#fff;box-shadow:0 2px 10px rgba(108,99,255,.4)}

/* ── QUALITY PICKER PANEL ── */
#qual-panel{position:absolute;bottom:70px;right:56px;background:rgba(10,10,18,.96);border:1px solid rgba(108,99,255,.25);border-radius:16px;padding:8px 6px;display:none;flex-direction:column;gap:3px;z-index:20;min-width:88px;box-shadow:0 8px 32px rgba(0,0,0,.7);backdrop-filter:blur(16px)}
#qual-panel.open{display:flex}
.q-item{padding:9px 14px;border-radius:10px;font-size:13px;font-weight:700;color:#bbb;cursor:pointer;text-align:center;transition:all .15s;font-family:monospace}
.q-item:hover{background:rgba(108,99,255,.2);color:#fff}
.q-item.on{background:linear-gradient(90deg,#f59e0b,#ef4444);color:#fff}

/* ── LOCK BUTTON (floating right side) ── */
#lock-cb{position:absolute;right:14px;top:50%;transform:translateY(-50%);z-index:10;background:rgba(255,215,0,.15);border:1px solid rgba(255,215,0,.3);color:var(--gold);opacity:0;transition:opacity .35s}
#lock-cb.vis{opacity:1}
#lock-cb.locked{background:rgba(255,71,87,.2);border-color:rgba(255,71,87,.4);color:var(--red)}

/* ── LOCKED NOTICE ── */
#lock-notice{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(255,71,87,.15);border:1px solid rgba(255,71,87,.35);color:var(--red);font-size:13px;font-weight:700;padding:10px 22px;border-radius:30px;pointer-events:none;opacity:0;transition:opacity .3s;z-index:20;display:flex;align-items:center;gap:8px}

/* ── DOUBLE-TAP SEEK FLASH ── */
.dt-flash{position:absolute;top:0;bottom:0;width:40%;display:flex;align-items:center;justify-content:center;pointer-events:none;opacity:0;transition:opacity .2s;z-index:8}
#dt-left{left:0;background:linear-gradient(to right,rgba(108,99,255,.28),transparent)}
#dt-right{right:0;background:linear-gradient(to left,rgba(108,99,255,.28),transparent)}
.dt-flash.show{opacity:1;animation:dt-fade .5s ease forwards}
@keyframes dt-fade{0%{opacity:1}70%{opacity:.9}100%{opacity:0}}
.dt-txt{font-size:13px;font-weight:800;color:#fff;display:flex;flex-direction:column;align-items:center;gap:4px}
.dt-txt svg{width:28px;height:28px;fill:#fff}

/* ── TOAST ── */
#toast{position:absolute;top:70px;left:50%;transform:translateX(-50%) translateY(-10px);background:rgba(10,10,20,.9);border:1px solid rgba(108,99,255,.3);color:#fff;font-size:12px;font-weight:700;padding:8px 18px;border-radius:30px;pointer-events:none;opacity:0;transition:all .3s;z-index:30;white-space:nowrap;backdrop-filter:blur(12px)}
#toast.show{opacity:1;transform:translateX(-50%) translateY(0)}

/* ── DOWNLOAD BUTTON (bottom right, outside video) ── */
#dl-strip{position:absolute;bottom:env(safe-area-inset-bottom,0);left:0;right:0;height:0px;display:flex;align-items:center;justify-content:flex-end;padding:0 16px;z-index:5;pointer-events:none}
/* Download is inside control bar, separate */

/* ── FULLSCREEN ROTATE ── */
@media screen and (orientation:landscape){
  #wrap{flex-direction:row}
}

/* ── MOBILE SMALL SCREENS ── */
@media(max-width:400px){
  #vol-range{width:48px}
  .vol-wrap .cb{display:none}
  #time-txt{font-size:10px}
}
</style>
</head>
<body>
<div id="wrap">
  <video id="vid" playsinline webkit-playsinline x-webkit-airplay="allow"></video>

  <!-- Loading -->
  <div id="ld">
    <div class="spin-ring"></div>
    <p>LOADING STREAM…</p>
  </div>

  <!-- Top gradient + titlebar -->
  <div id="overlay-top"></div>
  <div id="topbar">
    <span class="tb-logo">RWA PLAYER</span>
    <span class="tb-dot"></span>
    <span id="tb-title">Loading…</span>
    <span id="speed-badge">1×</span>
  </div>

  <!-- Double-tap flashes -->
  <div class="dt-flash" id="dt-left">
    <div class="dt-txt">
      <svg viewBox="0 0 24 24"><path d="M11 6L5 12l6 6V6z"/><path d="M18 6l-6 6 6 6V6z"/></svg>
      <span id="dt-l-txt">-10s</span>
    </div>
  </div>
  <div class="dt-flash" id="dt-right">
    <div class="dt-txt">
      <svg viewBox="0 0 24 24"><path d="M13 6l6 6-6 6V6z"/><path d="M6 6l6 6-6 6V6z"/></svg>
      <span id="dt-r-txt">+10s</span>
    </div>
  </div>

  <!-- Lock button -->
  <button class="cb" id="lock-cb" title="Lock/Unlock controls">
    <svg id="lock-ico" viewBox="0 0 24 24"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>
  </button>

  <!-- Lock notice -->
  <div id="lock-notice">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>
    Controls Locked
  </div>

  <!-- Toast -->
  <div id="toast"></div>

  <!-- Bottom gradient -->
  <div id="overlay-bot"></div>

  <!-- Speed Panel -->
  <div id="speed-panel">
    <div class="sp-item" data-s="0.25">0.25×</div>
    <div class="sp-item" data-s="0.5">0.5×</div>
    <div class="sp-item" data-s="0.75">0.75×</div>
    <div class="sp-item on" data-s="1">1×</div>
    <div class="sp-item" data-s="1.25">1.25×</div>
    <div class="sp-item" data-s="1.5">1.5×</div>
    <div class="sp-item" data-s="1.75">1.75×</div>
    <div class="sp-item" data-s="2">2×</div>
    <div class="sp-item" data-s="2.5">2.5×</div>
    <div class="sp-item" data-s="3">3×</div>
    <div class="sp-item" data-s="4">4×</div>
    <div class="sp-item" data-s="5">5×</div>
    <div class="sp-item" data-s="8">8×</div>
    <div class="sp-item" data-s="10">10×</div>
    <div class="sp-item" data-s="16">16×</div>
    <div class="sp-item" data-s="20">20×</div>
  </div>

  <!-- Quality Panel (HLS levels) -->
  <div id="qual-panel"></div>

  <!-- Controls -->
  <div id="ctrl">
    <!-- Seekbar -->
    <div id="seek-wrap">
      <div id="seek-track">
        <div id="seek-buf"></div>
        <div id="seek-prog"></div>
      </div>
      <div id="seek-thumb"></div>
      <div id="seek-tip">0:00</div>
    </div>

    <!-- Control Bar -->
    <div id="cbar">
      <!-- LEFT -->
      <div class="c-left">
        <!-- Play/Pause -->
        <button class="cb" id="play-cb" title="Play/Pause">
          <svg id="play-ico" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
        </button>
        <!-- Rewind 10s -->
        <button class="cb" id="rw-cb" title="Rewind 10s">
          <svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/><text x="12" y="14.5" text-anchor="middle" font-size="6.5" fill="white" font-weight="bold">10</text></svg>
        </button>
        <!-- Forward 10s -->
        <button class="cb" id="fw-cb" title="Forward 10s">
          <svg viewBox="0 0 24 24"><path d="M12 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z"/><text x="12" y="14.5" text-anchor="middle" font-size="6.5" fill="white" font-weight="bold">10</text></svg>
        </button>
        <!-- Volume -->
        <div class="vol-wrap">
          <button class="cb" id="vol-cb" title="Mute/Unmute">
            <svg id="vol-ico" viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>
          </button>
          <input type="range" id="vol-range" min="0" max="1" step="0.02" value="1">
        </div>
        <!-- Time -->
        <span id="time-txt">0:00 / 0:00</span>
      </div>

      <!-- RIGHT -->
      <div class="c-right">
        <!-- Download -->
        <button class="cb" id="dl-cb" title="Download Video">
          <svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5v2zm7-18v10.17l-3.59-3.58L7 10l5 5 5-5-1.41-1.41L13 12.17V2h-1z"/></svg>
        </button>
        <!-- Quality -->
        <button class="cb" id="qual-cb" title="Quality">
          <svg viewBox="0 0 24 24"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 14H8v-2h4v2zm4-4H8v-2h8v2zm0-4H8V7h8v2z"/></svg>
        </button>
        <!-- Speed -->
        <button class="cb" id="speed-cb" title="Playback Speed">
          <svg viewBox="0 0 24 24"><path d="M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44z"/><path d="M10.59 15.41a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z"/></svg>
        </button>
        <!-- Fullscreen -->
        <button class="cb" id="fs-cb" title="Fullscreen">
          <svg id="fs-ico" viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>
        </button>
      </div>
    </div>
  </div>
</div>

<script src="https://cdn.jsdelivr.net/npm/hls.js@latest"></script>
<script>
(function(){
'use strict';
const SRC = decodeURIComponent("${encodeURIComponent(url)}");
const PROXY_URL = '/proxy?url=';

// ── Elements ──
const vid     = document.getElementById('vid');
const wrap    = document.getElementById('wrap');
const ldEl    = document.getElementById('ld');
const playIco = document.getElementById('play-ico');
const playCb  = document.getElementById('play-cb');
const rwCb    = document.getElementById('rw-cb');
const fwCb    = document.getElementById('fw-cb');
const volCb   = document.getElementById('vol-cb');
const volIco  = document.getElementById('vol-ico');
const volR    = document.getElementById('vol-range');
const timeTxt = document.getElementById('time-txt');
const seekWrap= document.getElementById('seek-wrap');
const seekProg= document.getElementById('seek-prog');
const seekBuf = document.getElementById('seek-buf');
const seekThumb=document.getElementById('seek-thumb');
const seekTip = document.getElementById('seek-tip');
const ctrl    = document.getElementById('ctrl');
const topbar  = document.getElementById('topbar');
const ovTop   = document.getElementById('overlay-top');
const ovBot   = document.getElementById('overlay-bot');
const fsCb    = document.getElementById('fs-cb');
const fsIco   = document.getElementById('fs-ico');
const speedCb = document.getElementById('speed-cb');
const speedPanel=document.getElementById('speed-panel');
const speedBadge=document.getElementById('speed-badge');
const qualCb  = document.getElementById('qual-cb');
const qualPanel=document.getElementById('qual-panel');
const lockCb  = document.getElementById('lock-cb');
const lockIco = document.getElementById('lock-ico');
const lockNotice=document.getElementById('lock-notice');
const dlCb    = document.getElementById('dl-cb');
const toast   = document.getElementById('toast');
const dtLeft  = document.getElementById('dt-left');
const dtRight = document.getElementById('dt-right');
const dtLTxt  = document.getElementById('dt-l-txt');
const dtRTxt  = document.getElementById('dt-r-txt');
const tbTitle = document.getElementById('tb-title');

// ── State ──
let hls, hlsLevels=[], activeLevel=-1;
let ctrlVisible=true, ctrlTimer=null;
let locked=false;
let dragging=false;
let lastTap=0, tapTimer=null;
let toastTimer=null;

// ── HLS Init ──
function initPlayer(){
  tbTitle.textContent = decodeURIComponent(SRC.split('/').pop().split('?')[0]) || 'Video';

  if(Hls.isSupported()){
    hls = new Hls({
      maxBufferLength:900, maxMaxBufferLength:3600,
      maxBufferSize:100*1000*1000, maxBufferHole:5,
      startLevel:-1
    });
    hls.loadSource(PROXY_URL + encodeURIComponent(SRC));
    hls.attachMedia(vid);

    hls.on(Hls.Events.MANIFEST_PARSED, (_,d)=>{
      ldEl.style.display='none';
      hlsLevels = d.levels;
      buildQualPanel();
      vid.play().catch(()=>{});
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, (_,d)=>{
      updateQualUI(d.level);
    });

    hls.on(Hls.Events.FRAG_BUFFERED, ()=> updateBuffer());
    hls.on(Hls.Events.ERROR, (_,d)=>{
      if(d.fatal){
        if(d.type===Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if(d.type===Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else showToast('Stream Error');
      }
    });
  } else if(vid.canPlayType('application/vnd.apple.mpegurl')){
    vid.src = PROXY_URL + encodeURIComponent(SRC);
    vid.addEventListener('loadedmetadata',()=>{ ldEl.style.display='none'; vid.play().catch(()=>{}); });
  } else {
    ldEl.innerHTML='<span style="color:#ff4757;font-size:14px">❌ Browser HLS not supported</span>';
  }
}

// ── Quality Panel ──
function buildQualPanel(){
  let html = '<div class="q-item on" data-l="-1">Auto</div>';
  hlsLevels.forEach((l,i)=>{
    const h = l.height || '?';
    html += '<div class="q-item" data-l="'+i+'">'+(h>0?h+'p':'Level '+(i+1))+'</div>';
  });
  qualPanel.innerHTML = html;
  qualPanel.querySelectorAll('.q-item').forEach(el=>{
    el.addEventListener('click',()=>{
      const lv = parseInt(el.dataset.l);
      if(hls){ hls.currentLevel = lv; hls.loadLevel = lv; }
      qualPanel.classList.remove('open');
      showToast(lv===-1?'Quality: Auto':'Quality: '+el.textContent);
    });
  });
}
function updateQualUI(lv){
  qualPanel.querySelectorAll('.q-item').forEach(el=>{
    el.classList.toggle('on', parseInt(el.dataset.l)===lv);
  });
}

// ── Controls Visibility ──
function showCtrl(){
  if(locked) return;
  ctrlVisible=true;
  ctrl.classList.remove('ctrl-hidden');
  topbar.classList.remove('ctrl-hidden');
  ovTop.classList.remove('ov-hidden');
  ovBot.classList.remove('ov-hidden');
  lockCb.classList.add('vis');
  resetHide();
}
function hideCtrl(){
  if(vid.paused || speedPanel.classList.contains('open') || qualPanel.classList.contains('open')) return;
  ctrlVisible=false;
  ctrl.classList.add('ctrl-hidden');
  topbar.classList.add('ctrl-hidden');
  ovTop.classList.add('ov-hidden');
  ovBot.classList.add('ov-hidden');
  lockCb.classList.remove('vis');
}
function resetHide(){
  clearTimeout(ctrlTimer);
  ctrlTimer = setTimeout(hideCtrl, 3500);
}
wrap.addEventListener('mousemove', showCtrl);
wrap.addEventListener('touchstart', ()=>{ if(!locked) showCtrl(); else flashLockNotice(); },{passive:true});

// ── Play / Pause ──
function togglePlay(){
  if(locked) return;
  if(vid.paused) vid.play().catch(()=>{});
  else vid.pause();
  showCtrl();
}
playCb.addEventListener('click', e=>{ e.stopPropagation(); togglePlay(); });
vid.addEventListener('play', ()=>{
  playIco.setAttribute('d','M6 19h4V5H6v14zm8-14v14h4V5h-4z');
});
vid.addEventListener('pause', ()=>{
  playIco.setAttribute('d','M8 5v14l11-7z');
});
vid.addEventListener('waiting', ()=>{ ldEl.style.display='flex'; });
vid.addEventListener('playing', ()=>{ ldEl.style.display='none'; });

// ── Single tap = show/hide controls; Double tap = seek ──
let tapX = 0;
wrap.addEventListener('click', e=>{
  if(e.target.closest('.cb') || e.target.closest('#seek-wrap') || e.target.closest('#speed-panel') || e.target.closest('#qual-panel')) return;
  const now = Date.now();
  tapX = e.clientX;
  if(now - lastTap < 300){
    clearTimeout(tapTimer);
    handleDoubleTap(tapX);
  } else {
    tapTimer = setTimeout(()=>{
      if(ctrlVisible) hideCtrl(); else showCtrl();
    }, 220);
  }
  lastTap = now;
});

function handleDoubleTap(x){
  if(locked) return;
  const half = wrap.offsetWidth / 2;
  if(x < half){
    vid.currentTime = Math.max(0, vid.currentTime - 10);
    dtLTxt.textContent = '-10s';
    dtLeft.classList.add('show');
    setTimeout(()=> dtLeft.classList.remove('show'), 600);
  } else {
    vid.currentTime = Math.min(vid.duration||0, vid.currentTime + 10);
    dtRTxt.textContent = '+10s';
    dtRight.classList.add('show');
    setTimeout(()=> dtRight.classList.remove('show'), 600);
  }
  showCtrl();
}

// ── Skip buttons ──
rwCb.addEventListener('click', e=>{ e.stopPropagation(); vid.currentTime=Math.max(0,vid.currentTime-10); showToast('-10s'); showCtrl(); });
fwCb.addEventListener('click', e=>{ e.stopPropagation(); vid.currentTime=Math.min(vid.duration||0,vid.currentTime+10); showToast('+10s'); showCtrl(); });

// ── Seekbar ──
function getSeekPos(clientX){
  const r = seekWrap.getBoundingClientRect();
  return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
}
function applySeek(pos){
  const pct = pos*100;
  seekProg.style.width = pct+'%';
  seekThumb.style.left = pct+'%';
  if(!isNaN(vid.duration)) vid.currentTime = pos * vid.duration;
}
function updateSeekTip(clientX, pos){
  const r = seekWrap.getBoundingClientRect();
  seekTip.style.left = (clientX - r.left) + 'px';
  seekTip.textContent = fmtTime((pos||0) * (vid.duration||0));
}

seekWrap.addEventListener('mousedown', e=>{ e.stopPropagation(); dragging=true; seekWrap.classList.add('dragging'); applySeek(getSeekPos(e.clientX)); showCtrl(); });
document.addEventListener('mousemove', e=>{ if(dragging){ applySeek(getSeekPos(e.clientX)); updateSeekTip(e.clientX, getSeekPos(e.clientX)); } });
document.addEventListener('mouseup', ()=>{ if(dragging){ dragging=false; seekWrap.classList.remove('dragging'); } });
seekWrap.addEventListener('mousemove', e=>{ updateSeekTip(e.clientX, getSeekPos(e.clientX)); });

seekWrap.addEventListener('touchstart', e=>{ e.stopPropagation(); dragging=true; seekWrap.classList.add('dragging'); applySeek(getSeekPos(e.touches[0].clientX)); showCtrl(); },{passive:true});
document.addEventListener('touchmove', e=>{ if(dragging) applySeek(getSeekPos(e.touches[0].clientX)); },{passive:true});
document.addEventListener('touchend', ()=>{ if(dragging){ dragging=false; seekWrap.classList.remove('dragging'); } });

vid.addEventListener('timeupdate', ()=>{
  if(dragging || isNaN(vid.duration)) return;
  const pct = (vid.currentTime/vid.duration)*100;
  seekProg.style.width = pct+'%';
  seekThumb.style.left = pct+'%';
  timeTxt.textContent = fmtTime(vid.currentTime)+' / '+fmtTime(vid.duration);
});

function updateBuffer(){
  if(vid.buffered.length>0 && vid.duration>0){
    seekBuf.style.width = (vid.buffered.end(vid.buffered.length-1)/vid.duration*100)+'%';
  }
}
vid.addEventListener('progress', updateBuffer);

// ── Volume ──
function setVolIcon(v){
  const paths = {
    off:'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    low:'M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z',
    hi:'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'
  };
  const k = v===0?'off':v<0.5?'low':'hi';
  volIco.setAttribute('d', paths[k]);
}
volCb.addEventListener('click', e=>{
  e.stopPropagation();
  vid.muted = !vid.muted;
  volR.value = vid.muted ? 0 : vid.volume;
  setVolIcon(vid.muted ? 0 : vid.volume);
  updateVolBar();
  showCtrl();
});
volR.addEventListener('input', e=>{
  vid.volume = parseFloat(e.target.value);
  vid.muted = vid.volume===0;
  setVolIcon(vid.volume);
  updateVolBar();
  showCtrl();
});
function updateVolBar(){
  const pct = (vid.muted ? 0 : vid.volume)*100;
  volR.style.background = 'linear-gradient(to right,var(--p2) '+pct+'%,rgba(255,255,255,.18) '+pct+'%)';
}
// Init volume
const sv = parseFloat(localStorage.getItem('rwa_vol')||'1');
vid.volume = sv; volR.value=sv; updateVolBar(); setVolIcon(sv);
vid.addEventListener('volumechange',()=>{ localStorage.setItem('rwa_vol', vid.volume); updateVolBar(); setVolIcon(vid.muted?0:vid.volume); });

// ── Speed ──
speedCb.addEventListener('click', e=>{
  e.stopPropagation();
  speedPanel.classList.toggle('open');
  qualPanel.classList.remove('open');
  showCtrl(); clearTimeout(ctrlTimer);
});
speedPanel.querySelectorAll('.sp-item').forEach(el=>{
  el.addEventListener('click', ()=>{
    const s = parseFloat(el.dataset.s);
    vid.playbackRate = s;
    speedBadge.textContent = s+'×';
    speedBadge.style.background = s===1?'var(--p)':s>1?'#ef4444':'#f59e0b';
    speedPanel.querySelectorAll('.sp-item').forEach(x=> x.classList.remove('on'));
    el.classList.add('on');
    speedPanel.classList.remove('open');
    showToast('Speed: '+s+'×');
    showCtrl();
  });
});

// ── Quality ──
qualCb.addEventListener('click', e=>{
  e.stopPropagation();
  qualPanel.classList.toggle('open');
  speedPanel.classList.remove('open');
  showCtrl(); clearTimeout(ctrlTimer);
});

// ── Lock ──
function flashLockNotice(){
  lockNotice.style.opacity='1';
  setTimeout(()=> lockNotice.style.opacity='0', 1400);
}
lockCb.addEventListener('click', e=>{
  e.stopPropagation();
  locked = !locked;
  if(locked){
    lockIco.setAttribute('d','M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z');
    lockCb.classList.add('locked');
    ctrl.classList.add('ctrl-hidden');
    topbar.classList.add('ctrl-hidden');
    showToast('🔒 Controls Locked');
  } else {
    lockIco.setAttribute('d','M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2z');
    lockCb.classList.remove('locked');
    showCtrl();
    showToast('🔓 Controls Unlocked');
  }
});

// ── Download ──
dlCb.addEventListener('click', e=>{
  e.stopPropagation();
  showToast('⬇️ Download starting…');
  const a = document.createElement('a');
  a.href = SRC;
  a.download = 'RWA_Video_'+Date.now()+'.ts';
  a.target = '_blank';
  a.click();
});

// ── Fullscreen + Auto-rotate ──
async function enterFS(){
  try{
    await wrap.requestFullscreen?.() || wrap.webkitRequestFullscreen?.();
    // Auto-rotate to landscape on mobile
    if(screen.orientation?.lock){
      try{ await screen.orientation.lock('landscape'); }catch(e){}
    }
    fsIco.setAttribute('d','M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z');
  }catch(e){}
}
async function exitFS(){
  try{
    await document.exitFullscreen?.() || document.webkitExitFullscreen?.();
    if(screen.orientation?.unlock) screen.orientation.unlock();
    fsIco.setAttribute('d','M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z');
  }catch(e){}
}
fsCb.addEventListener('click', e=>{
  e.stopPropagation();
  document.fullscreenElement ? exitFS() : enterFS();
  showCtrl();
});
// Double-tap fullscreen
vid.addEventListener('dblclick', ()=>{
  document.fullscreenElement ? exitFS() : enterFS();
});
document.addEventListener('fullscreenchange', ()=>{
  const isFull = !!document.fullscreenElement;
  fsIco.setAttribute('d', isFull
    ? 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z'
    : 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z');
});

// ── Keyboard shortcuts ──
document.addEventListener('keydown', e=>{
  if(['INPUT','TEXTAREA'].includes(e.target.tagName)) return;
  switch(e.code){
    case 'Space': e.preventDefault(); togglePlay(); break;
    case 'ArrowLeft': vid.currentTime=Math.max(0,vid.currentTime-5); showToast('-5s'); showCtrl(); break;
    case 'ArrowRight': vid.currentTime=Math.min(vid.duration||0,vid.currentTime+5); showToast('+5s'); showCtrl(); break;
    case 'ArrowUp': vid.volume=Math.min(1,vid.volume+0.1); volR.value=vid.volume; updateVolBar(); showCtrl(); break;
    case 'ArrowDown': vid.volume=Math.max(0,vid.volume-0.1); volR.value=vid.volume; updateVolBar(); showCtrl(); break;
    case 'KeyF': document.fullscreenElement ? exitFS() : enterFS(); break;
    case 'KeyM': volCb.click(); break;
    case 'KeyL': vid.currentTime=Math.min(vid.duration||0,vid.currentTime+10); showCtrl(); break;
    case 'KeyJ': vid.currentTime=Math.max(0,vid.currentTime-10); showCtrl(); break;
  }
});

// ── Close panels on outside click ──
document.addEventListener('click', e=>{
  if(!e.target.closest('#speed-panel') && !e.target.closest('#speed-cb')) speedPanel.classList.remove('open');
  if(!e.target.closest('#qual-panel') && !e.target.closest('#qual-cb')) qualPanel.classList.remove('open');
});

// ── Toast ──
function showToast(msg){
  clearTimeout(toastTimer);
  toast.textContent = msg;
  toast.classList.add('show');
  toastTimer = setTimeout(()=> toast.classList.remove('show'), 2000);
}

// ── Helpers ──
function fmtTime(s){
  if(!s||isNaN(s)) return '0:00';
  const h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=Math.floor(s%60);
  return h>0 ? h+':'+(m<10?'0':'')+m+':'+(sec<10?'0':'')+sec : m+':'+(sec<10?'0':'')+sec;
}

// ── Start ──
initPlayer();
showCtrl();
})();
</script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html');
  res.send(html);
});
// ==================== END GOD LEVEL PLAYER ====================
  res.send(html);
});

// Start server
if (process.env.VERCEL) {
  module.exports = app;
} else {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}
