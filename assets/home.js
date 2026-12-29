import { createPhysicsScene } from './home-physics.js?v=4';
import { loadChangelog } from './suwa-changelog.js';

(() => {
  'use strict';

  const site = document.querySelector('.site');
  const panel = document.getElementById('project-display');
  const surface = site.querySelector('.screen-surface');
  const content = surface.querySelector('.screen-content');
  const main = content.querySelector('main');
  const canvas = surface.querySelector('.screen-canvas');
  const physicsCanvas = surface.querySelector('.physics-canvas');
  const video = surface.querySelector('.project-video');
  const heading = panel.querySelector('.project-heading');
  const link = panel.querySelector('.project-link');
  const changelogButton = panel.querySelector('.project-changelog');
  const labels = [link, changelogButton];
  const closeButton = panel.querySelector('.project-close');
  const changelog = document.getElementById('suwa-changelog');
  const socials = surface.querySelector('.screen-socials');
  const description = panel.querySelector('.project-description');
  const status = document.getElementById('project-status');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 520px)');
  const canHover = matchMedia('(any-hover: hover)');
  const socialLinks = [
    { link: surface.querySelector('.screen-social--github'), x: .19, y: .22, vx: 96, vy: 67 },
    { link: surface.querySelector('.screen-social--linkedin'), x: .81, y: .76, vx: -89, vy: -58 }
  ].filter(({ link }) => link);
  const effects = { curvature: .15, rolling: .85, period: 4.6, wear: .75, letterGrit: .65 };
  const socialFrameInterval = 1000 / 24;
  const changelogDuration = 840;
  const labelCharacterInterval = 40;
  const projects = new Map();
  const typingByElement = new WeakMap();
  const visitedViews = new WeakSet();
  const source = document.createElement('canvas');
  const textContext = source.getContext('2d');
  const textLayers = [main, panel].map(root => {
    const image = document.createElement('canvas');
    return { root, image, context: image.getContext('2d'), bounds: null, dirty: true };
  });
  const branchElements = main.querySelectorAll('.project-branch');
  for (const element of branchElements) {
    const vertical = element.classList.contains('project-branch-stem');
    const length = vertical ? 5 : 3;
    typingByElement.set(element, { element, vertical, length, visible: length });
  }
  const patch = document.createElement('canvas');
  const patchContext = patch.getContext('2d');
  const maxRenderPixels = 1920 * 1080;
  let patchBounds = null;
  let layoutDirty = true;
  let decorationsDirty = true;
  let sceneDirty = true;
  let geometryDirty = true;
  let controls = [];
  let controlBounds = [];
  let textRuns = [];
  let changelogRuns = [];
  let changelogBounds = null;
  let changelogOpen = false;
  let changelogTime = 0;
  let changelogProgress = 0;
  let descriptionOpacity = 1;
  let logOpacity = 0;
  let changelogTransition = null;
  let labelOpacity = 1;
  let headingLift = 0;
  let closeY = 0;
  let branchLines = [];
  let screenWidth = 0;
  let screenHeight = 0;
  let socialInsetX = 0;
  let socialInsetY = 0;
  let depth = 0;
  let transition = null;
  let active = null;
  let renderer = null;
  let frameId = 0;
  let nextFrame = 0;
  let lastTick = 0;
  let nextSocialFrame = 0;
  let elapsed = 0;
  let inView = false;
  const glassColor = new Float32Array(3);
  let typing = null;
  let typingSteps = [];
  let videoFade = { from: 0, to: 0, started: 0 };
  let videoPauseTimer = 0;
  let videoFrameId = 0;
  let videoDirty = true;
  const physics = createPhysicsScene(physicsCanvas, surface.querySelector('.physics-input'), {
    requestRender, project: projectPhysicsPoint, unproject: unprojectPhysicsPoint, reducedMotion
  });

  function watchVideoFrames() {
    if (!video.requestVideoFrameCallback || videoFrameId || video.paused || document.hidden || !inView) return;
    videoFrameId = video.requestVideoFrameCallback(() => {
      videoFrameId = 0;
      videoDirty = true;
      watchVideoFrames();
    });
  }

  function stopVideoFrames() {
    if (videoFrameId) video.cancelVideoFrameCallback(videoFrameId);
    videoFrameId = 0;
  }

  video.addEventListener('playing', watchVideoFrames);
  video.addEventListener('pause', stopVideoFrames);
  video.addEventListener('emptied', () => { stopVideoFrames(); videoDirty = true; });
  video.addEventListener('loadeddata', () => { videoDirty = true; });
  video.addEventListener('seeked', () => { videoDirty = true; });

  function videoAmount(now) {
    if (reducedMotion.matches) return 0;
    const duration = videoFade.to ? 2200 : 850;
    const progress = Math.max(0, Math.min(1, (now - videoFade.started) / duration));
    const eased = videoFade.to ? progress * progress * (3 - 2 * progress) : 1 - Math.pow(1 - progress, 3);
    return videoFade.from + (videoFade.to - videoFade.from) * eased;
  }

  function fadeVideo(visible) {
    const target = visible ? 1 : 0;
    if (videoFade.to === target) return;
    const now = performance.now();
    videoFade = { from: videoAmount(now), to: target, started: now };
    requestRender();
  }

  function syncVideo() {
    clearTimeout(videoPauseTimer);
    if (!active?.video || reducedMotion.matches) {
      fadeVideo(false);
      if (reducedMotion.matches || document.hidden || !inView) video.pause();
      else videoPauseTimer = setTimeout(() => video.pause(), 850);
      return;
    }
    if (document.hidden || !inView) { video.pause(); return; }
    const requestedSource = active.video;
    if (video.getAttribute('src') !== requestedSource) {
      // Withhold the source entirely until selection; preload is only a hint.
      fadeVideo(false);
      video.src = requestedSource;
      video.load();
    }
    video.play().then(() => {
      // play() also resolves when reopening during the fade-out, while the
      // video is still playing and will not emit another playing event.
      if (active?.video === requestedSource && !reducedMotion.matches && !document.hidden && inView) {
        fadeVideo(true);
      }
    }).catch(() => {
      if (video.getAttribute('src') === requestedSource && video.paused) fadeVideo(false);
    });
  }

  video.addEventListener('error', () => fadeVideo(false));

  function revealStep(step, count) {
    if (step.visible === count) return;
    step.visible = count;
    textLayers[step.detail ? 1 : 0].dirty = true;
    sceneDirty = true;
    const { element, length, characters, vertical } = step;
    if (count === length) {
      element.style.clipPath = '';
    } else if (!characters) {
      const remaining = 100 * (1 - count / length);
      element.style.clipPath = vertical ? `inset(0 0 ${remaining}% 0)` : `inset(0 ${remaining}% 0 0)`;
    } else if (!count) {
      element.style.clipPath = 'inset(0 100% 0 0)';
    } else {
      const range = document.createRange();
      range.setStart(element.firstChild, 0);
      range.setEnd(element.firstChild, characters.slice(0, count).join('').length);
      const width = element.getBoundingClientRect().width;
      const remaining = width ? 100 * (1 - range.getBoundingClientRect().width / width) : 0;
      element.style.clipPath = `inset(-4px ${remaining}% -6px -4px)`;
    }
  }

  function finishTyping() {
    typing = null;
    typingSteps.forEach(step => revealStep(step, step.length));
    typingSteps = [];
  }

  function startTyping(root, view = root) {
    finishTyping();
    // Keep complete text in the DOM, with its final layout and accessible names.
    // Only its visual reveal changes, in the same reading order as the HTML.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement.closest('.typing-word, [hidden]')) nodes.push(walker.currentNode);
    }
    for (const node of nodes) {
      const fragment = document.createDocumentFragment();
      for (const part of node.textContent.match(/\s+|\S+/g) || []) {
        if (/^\s+$/.test(part)) {
          fragment.append(document.createTextNode(part));
          continue;
        }
        const element = document.createElement('span');
        element.className = 'typing-word';
        element.textContent = part;
        const characters = Array.from(part);
        const length = characters.length;
        typingByElement.set(element, { element, characters, length, visible: length, detail: root === panel });
        fragment.append(element);
      }
      node.replaceWith(fragment);
    }
    if (visitedViews.has(view)) return;
    visitedViews.add(view);
    if (reducedMotion.matches) return;
    // Branch strokes follow the text around them in DOM order.
    typingSteps = [...root.querySelectorAll('.typing-word, .project-branch')]
      .filter(element => !element.closest('[hidden]'))
      .map(element => typingByElement.get(element));
    let length = 0;
    for (const step of typingSteps) {
      step.start = length;
      length += step.length + (step.characters ? 1 : 0);
      revealStep(step, 0);
    }
    typing = { started: performance.now(), length, previous: -1 };
    requestRender();
  }

  function updateTyping(now) {
    // Leave a partially typed blurb as-is until it has faded out.
    if (!typing || (active && changelogOpen)) return;
    const count = Math.floor((now - typing.started) / 20);
    if (count !== typing.previous) {
      typingSteps.forEach(step => revealStep(step,
        Math.max(0, Math.min(step.length, count - step.start))));
      typing.previous = count;
    }
    if (count >= typing.length) finishTyping();
  }

  const vertexShader = `
    attribute vec2 a_position;
    attribute vec2 a_uv;
    uniform float u_bulge;
    uniform vec2 u_screenScale;
    varying vec2 v_uv;
    void main() {
      float x = a_position.x;
      float y = a_position.y;
      float z = u_bulge * (2.0 - x*x - y*y);
      float distance = 3.7 - z;
      gl_Position = vec4(a_position * 3.4 * u_screenScale, distance * .1, distance);
      v_uv = a_uv;
    }
  `;
  const fragmentShader = `
 precision highp float;
 varying vec2 v_uv;
 uniform sampler2D u_texture;
 uniform sampler2D u_video;
 uniform sampler2D u_physics;
 uniform vec2 u_videoScale;
 uniform float u_videoFade,u_physicsOpacity;
 uniform vec2 u_density;
 uniform float u_scan,u_time,u_roll,u_period,u_wear,u_letterGrit;
 uniform vec3 u_base;
 float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
 void main(){
   // Render the light directly on black. Safari can skip CSS filters on WebGL layers.
   vec2 p=abs(v_uv*2.0-1.0)-vec2(.59,.58);
   float sd=length(max(p,0.0))-.33;
   float coverage=1.;
   vec3 glow=vec3(0.);
   if(sd>-.12){
     vec2 halfSize=vec2(220.,187.)*u_density;
     float pixels=sd/length(normalize(max(p,0.))/halfSize);
     // Feather the glass and green spill together. Anchor grain to the display.
     float feather=min(36.,.1*min(halfSize.x,halfSize.y));
     float edge=pixels/feather+.22*(hash(floor(gl_FragCoord.xy))-.5);
     coverage=1.-smoothstep(-1.,1.,edge);
     glow=vec3(.60,1.,.79)*.26*(1.-smoothstep(-1.,2.2,edge));
     if(coverage<=0.){
       gl_FragColor=vec4(glow,1.);
       return;
     }
   }
   float rollY=1.2-fract(u_time/u_period+.32)*1.4;
   // Tilt the light three degrees, independent of the screen's aspect ratio.
   float rollSlope=.052408*(440.*u_density.x)/(374.*u_density.y);
   float dy=v_uv.y-rollY+(v_uv.x-.5)*rollSlope;
   float band=exp(-dy*dy/.0064)*u_roll;
   float trailing=exp(-(dy-.065)*(dy-.065)/.0012)*u_roll;
   float tick=floor(u_time*16.0);
   float rowNoise=hash(vec2(floor(v_uv.y*300.*u_density.y),tick));
   float cycle=fract(u_time/4.8);
   float burst=smoothstep(.86,.90,cycle)*(1.0-smoothstep(.97,1.0,cycle));
   float trackingY=.5+hash(vec2(floor(u_time/4.8),19.))*.32;
   float trackDistance=(v_uv.y-trackingY)/.013;
   float tracking=exp(-trackDistance*trackDistance)*burst*u_wear;
   vec2 sampleUV=v_uv;
   sampleUV.x+=((rowNoise-.5)*.0018*u_wear+tracking*.009)/u_density.x;
   vec2 samples=vec2(520.,360.)*u_density;
   vec2 coarseUV=(floor(sampleUV*samples)+.5)/samples;
   sampleUV=mix(sampleUV,coarseUV,u_wear*.65);
   vec3 sharp=texture2D(u_texture,sampleUV).rgb;
   vec3 smear=texture2D(u_texture,sampleUV-vec2(.0022,0.)/u_density).rgb*.24
             +texture2D(u_texture,sampleUV+vec2(.0022,0.)/u_density).rgb*.24
             +sharp*.52;
   vec3 ghost=texture2D(u_texture,sampleUV-vec2(.0065,.0008)/u_density).rgb;
   vec3 c=mix(sharp,smear,u_wear*.78);
   c=mix(c,ghost,u_wear*.095);
   vec3 bloom=(texture2D(u_texture,sampleUV+vec2(.0045,.0025)/u_density).rgb
             +texture2D(u_texture,sampleUV-vec2(.0045,.0025)/u_density).rgb)*.5;
   c-=max(vec3(0.),u_base-bloom)*u_wear*.12;
   float inkMask=smoothstep(.045,.34,u_base.g-sharp.g);
   if(u_physicsOpacity>0.){
     vec4 shapes=texture2D(u_physics,sampleUV);
     c=mix(c,shapes.rgb,shapes.a*u_physicsOpacity*(1.-inkMask));
   }
   // The moving image shares the glass curvature and tracking distortion.
   // Keep the dark lettering clear while the footage retains its color.
   if(u_videoFade>0.){
     vec2 videoUV=(sampleUV-.5)*u_videoScale+.5;
     vec3 footage=texture2D(u_video,videoUV).rgb*.6
                 +texture2D(u_video,videoUV-vec2(.0022,0.)).rgb*.2
                 +texture2D(u_video,videoUV+vec2(.0022,0.)).rgb*.2;
     footage=clamp((footage-.5)*1.25+.5,0.,1.)*.85;
     c+=(footage-u_base)*u_videoFade*(1.-inkMask);
   }
   float raster=.5+.5*sin(v_uv.y*300.*u_density.y*6.283185);
   c=mix(c,u_base,u_scan*(1.-raster)*(.10+.23*u_wear));
   float letterFleck=hash(floor(sampleUV*vec2(620.,510.)*u_density)+vec2(83.,11.));
   float wornPatches=smoothstep(.84,.97,letterFleck)*.62;
   float unevenPhosphor=.88+.16*hash(floor(sampleUV*vec2(240.,310.)*u_density)+vec2(4.,19.));
   vec3 wornInk=u_base+(c-u_base)*unevenPhosphor*(1.-wornPatches);
   c=mix(c,wornInk,inkMask*u_letterGrit);
   // Keep the rolling light on the glass without displacing or relighting the ink.
   c-=vec3((band*.040-trailing*.015)*(1.-inkMask));
   gl_FragColor=vec4(mix(glow,c,coverage),1.);
 }`;

  function createRenderer() {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
    // Safari can return a context whose drawing buffer could not be allocated.
    if (!gl || gl.isContextLost() || !textContext || !patchContext || textLayers.some(layer => !layer.context) ||
        gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    const shaders = [];
    const buffers = [];
    const textures = [];
    let program;
    let uploadedVideoFrame = -1;
    let uploadedVideoSource = '';
    try {
      for (const [type, code] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, fragmentShader]]) {
        const shader = gl.createShader(type);
        shaders.push(shader);
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      }
      program = gl.createProgram();
      shaders.forEach(shader => gl.attachShader(program, shader));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);

      const positions = [];
      const coordinates = [];
      const columns = 42;
      const rows = 36;
      function vertex(column, row) {
        positions.push(column / columns * 2 - 1, 1 - row / rows * 2);
        coordinates.push(column / columns, row / rows);
      }
      // Extend the grid into the black surround without changing the screen projection.
      for (let row = -6; row < rows + 6; row++) {
        for (let column = -6; column < columns + 6; column++) {
          vertex(column, row); vertex(column + 1, row); vertex(column, row + 1);
          vertex(column + 1, row); vertex(column + 1, row + 1); vertex(column, row + 1);
        }
      }
      for (const [name, data] of [['a_position', positions], ['a_uv', coordinates]]) {
        const buffer = gl.createBuffer();
        buffers.push(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      }
      function createTexture(name, unit) {
        const texture = gl.createTexture();
        textures.push(texture);
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.uniform1i(gl.getUniformLocation(program, 'u_' + name), unit);
        return texture;
      }
      const texture = createTexture('texture', 0);
      const videoTexture = createTexture('video', 1);
      const physicsTexture = createTexture('physics', 2);
      gl.activeTexture(gl.TEXTURE0);
      const uniforms = {};
      for (const name of ['bulge', 'screenScale', 'density', 'scan', 'time', 'roll', 'period', 'wear', 'base', 'letterGrit', 'videoScale', 'videoFade', 'physicsOpacity']) {
        uniforms[name] = gl.getUniformLocation(program, 'u_' + name);
      }
      const set = (name, value) => gl.uniform1f(uniforms[name], value);
      return {
        uploadBackground() {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        },
        uploadText() {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, patchBounds.x, patchBounds.y,
            gl.RGBA, gl.UNSIGNED_BYTE, patch);
        },
        uploadPhysics() {
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, physicsTexture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, physicsCanvas);
          gl.activeTexture(gl.TEXTURE0);
        },
        resize(width, height) {
          // Bound the full-screen fragment work, including on large/high-DPI displays.
          const frameWidth = canvas.clientWidth;
          const frameHeight = canvas.clientHeight;
          const ratio = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(maxRenderPixels / (frameWidth * frameHeight)));
          const pixelWidth = Math.max(1, Math.floor(frameWidth * ratio));
          const pixelHeight = Math.max(1, Math.floor(frameHeight * ratio));
          if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
          if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
          if (gl.isContextLost() ||
              gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.useProgram(program);
          gl.uniform2f(uniforms.screenScale, width / frameWidth, height / frameHeight);
          // Keep the scanlines and lettering wear at the same pixel scale.
          gl.uniform2f(uniforms.density, width / 440, height / 374);
          return true;
        },
        paint(amount, physicsOpacity) {
          if (gl.isContextLost()) return false;
          const ready = video.readyState >= 2 && video.videoWidth > 0;
          // Older browsers can use the decoded-frame counter. Both bundled
          // montages are 24fps, which also bounds the final clock-based fallback.
          const decodedFrame = video.requestVideoFrameCallback ? 0 :
            (video.getVideoPlaybackQuality?.().totalVideoFrames ?? Math.floor(video.currentTime * 24));
          if (amount > 0 && ready &&
              (videoDirty || uploadedVideoFrame !== decodedFrame || uploadedVideoSource !== video.currentSrc)) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, videoTexture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
            gl.activeTexture(gl.TEXTURE0);
            videoDirty = false;
            uploadedVideoFrame = decodedFrame;
            uploadedVideoSource = video.currentSrc;
          }
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.useProgram(program);
          set('bulge', effects.curvature);
          set('scan', 1);
          set('time', reducedMotion.matches ? 0 : elapsed);
          set('roll', reducedMotion.matches ? 0 : effects.rolling);
          set('period', effects.period);
          set('wear', effects.wear);
          gl.uniform3fv(uniforms.base, glassColor);
          set('physicsOpacity', physics ? physicsOpacity : 0);
          set('letterGrit', effects.letterGrit);
          set('videoFade', ready ? amount * .21 : 0);
          const videoAspect = ready ? video.videoWidth / video.videoHeight : 1;
          const screenAspect = screenWidth / screenHeight;
          gl.uniform2f(uniforms.videoScale, Math.min(1, screenAspect / videoAspect),
            Math.min(1, videoAspect / screenAspect));
          gl.drawArrays(gl.TRIANGLES, 0, positions.length / 2);
          return !gl.isContextLost();
        }
      };
    } catch (error) {
      buffers.forEach(buffer => gl.deleteBuffer(buffer));
      textures.forEach(texture => gl.deleteTexture(texture));
      if (program) gl.deleteProgram(program);
      console.warn('CRT rendering unavailable; using the text display.', error);
      return null;
    } finally {
      shaders.forEach(shader => gl.deleteShader(shader));
    }
  }

  function plane(detail) {
    return detail
      ? { scale: 900 / (900 - (1 - depth) * 60), opacity: Math.max(0, Math.min(1, (depth - .18) / .82)) }
      : { scale: 900 / (900 + depth * 180), opacity: (1 - depth * .8) * (1 - changelogProgress) };
  }

  function prepareTextLayers() {
    const ratioX = source.width / screenWidth;
    const ratioY = source.height / screenHeight;
    const regions = [];
    textLayers.forEach((layer, index) => {
      const runs = textRuns.filter(run => Number(run.detail) === index);
      if (index === 0) runs.push(...branchLines);
      // Reserve the scrolling viewport and the full path of the heading, never the archive height.
      if (index === 1 && changelogBounds) runs.push(changelogBounds);
      if (index === 1 && !changelogButton.hidden) {
        const close = runs.find(run => run.control === closeButton);
        if (close) runs.push({ ...close, top: close.top - headingLift, bottom: close.bottom - headingLift });
      }
      layer.dirty = true;
      layer.bounds = null;
      if (!runs.length) return;
      // Include the glow, glyph overhang, and underlines before scaling a plane.
      const x = Math.floor((Math.min(...runs.map(run => run.x)) - 8) * ratioX);
      const y = Math.floor((Math.min(...runs.map(run => run.top)) - 8) * ratioY);
      const right = Math.ceil((Math.max(...runs.map(run => run.x + run.width)) + 8) * ratioX);
      const bottom = Math.ceil((Math.max(...runs.map(run => run.bottom)) + 8) * ratioY);
      layer.bounds = { x, y, width: right - x, height: bottom - y };
      if (layer.image.width !== right - x) layer.image.width = right - x;
      if (layer.image.height !== bottom - y) layer.image.height = bottom - y;
      // The depth animation is monotonic: its two endpoints cover every frame.
      for (const scale of index ? [1, 900 / 840] : [900 / 1080, 1]) {
        regions.push({
          left: source.width / 2 + (x - source.width / 2) * scale,
          top: source.height / 2 + (y - source.height / 2) * scale,
          right: source.width / 2 + (right - source.width / 2) * scale,
          bottom: source.height / 2 + (bottom - source.height / 2) * scale
        });
      }
    });
    patchBounds = null;
    if (!regions.length) return;
    const x = Math.max(0, Math.floor(Math.min(...regions.map(region => region.left))) - 2);
    const y = Math.max(0, Math.floor(Math.min(...regions.map(region => region.top))) - 2);
    const right = Math.min(source.width, Math.ceil(Math.max(...regions.map(region => region.right))) + 2);
    const bottom = Math.min(source.height, Math.ceil(Math.max(...regions.map(region => region.bottom))) + 2);
    if (right <= x || bottom <= y) return;
    patchBounds = { x, y, width: right - x, height: bottom - y };
    if (patch.width !== patchBounds.width) patch.width = patchBounds.width;
    if (patch.height !== patchBounds.height) patch.height = patchBounds.height;
  }

  function buildBackground() {
    const style = getComputedStyle(document.documentElement);
    const background = style.getPropertyValue('--glass').trim();
    const rgb = parseInt(background.slice(1), 16);
    glassColor[0] = (rgb >> 16) / 255;
    glassColor[1] = ((rgb >> 8) & 255) / 255;
    glassColor[2] = (rgb & 255) / 255;
    const ctx = textContext;
    ctx.setTransform(source.width / screenWidth, 0, 0, source.height / screenHeight, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, screenWidth, screenHeight);
    const glare = ctx.createRadialGradient(screenWidth * .43, screenHeight * .21, 0,
      screenWidth * .43, screenHeight * .33, Math.max(screenWidth, screenHeight) * .67);
    glare.addColorStop(0, 'rgba(255,255,255,.045)');
    glare.addColorStop(1, 'rgba(0,0,0,.018)');
    ctx.fillStyle = glare;
    ctx.fillRect(0, 0, screenWidth, screenHeight);
    // Also clears any text left outside the new crop after a layout change.
    renderer.uploadBackground();
  }

  function paintRun(ctx, run, x = run.x, y = run.y) {
    const text = run.word ? run.word.characters.slice(0, run.word.visible).join('') : run.text;
    if (!text) return;
    ctx.font = run.font;
    ctx.letterSpacing = run.spacing;
    ctx.fillStyle = ctx.shadowColor = run.color;
    ctx.shadowBlur = 1.2;
    if (run.bullet) ctx.fillText('•', x - 16, y);
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    if (run.underline) {
      const opacity = ctx.globalAlpha;
      ctx.globalAlpha = opacity * .6;
      const width = text === run.text ? run.width : ctx.measureText(text).width;
      ctx.fillRect(x, y + 5, width, 1);
      ctx.globalAlpha = opacity;
    }
  }

  function paintChangelog(ctx) {
    const { x, top, width, bottom } = changelogBounds;
    const scroll = changelog.scrollTop;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, width, bottom - top);
    ctx.clip();
    for (const run of changelogRuns) {
      if (run.bottom < top + scroll) continue;
      if (run.top > bottom + scroll) break;
      paintRun(ctx, run, run.x, run.y - scroll);
    }
    ctx.restore();
  }

  function fadeTextLayer(ctx, opacity) {
    // WebKit can ignore globalAlpha on shadowed fillText. Apply the fade once
    // to the finished glyphs, their shadows and underlines together.
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.globalAlpha = opacity;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  function buildText() {
    if (!patchBounds) return;
    textLayers.forEach((layer, index) => {
      if (!layer.bounds || !layer.dirty) return;
      const ctx = layer.context;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, layer.image.width, layer.image.height);
      ctx.setTransform(source.width / screenWidth, 0, 0, source.height / screenHeight,
        -layer.bounds.x, -layer.bounds.y);
      if (index === 0) {
        for (const { x, top, width, height, color, step } of branchLines) {
          const progress = step.visible / step.length;
          if (!progress) continue;
          ctx.fillStyle = color;
          ctx.fillRect(x, top, step.vertical ? width : width * progress, step.vertical ? height * progress : height);
        }
      }
      ctx.textBaseline = 'alphabetic';
      const foreground = [];
      for (const run of textRuns) {
        if (Number(run.detail) !== index) continue;
        if (run.detail && run.control && (run.control === closeButton || labelOpacity === 1)) {
          foreground.push(run);
        } else if (!run.detail || descriptionOpacity || run.control) {
          paintRun(ctx, run);
        }
      }
      if (index === 1) {
        if (changelogBounds && logOpacity) paintChangelog(ctx);
        const opacity = Math.max(descriptionOpacity, logOpacity);
        if (opacity < 1) fadeTextLayer(ctx, opacity);
        // Close and the incoming typewriter stay at full strength.
        for (const run of foreground) {
          paintRun(ctx, run, run.x, run.y + (run.control === closeButton ? closeY : 0));
        }
      }
      layer.dirty = false;
    });
    const ctx = patchContext;
    const { x, y, width, height } = patchBounds;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(source, x, y, width, height, 0, 0, width, height);
    textLayers.forEach((layer, index) => {
      if (!layer.bounds) return;
      const { scale, opacity } = plane(index === 1);
      if (!opacity) return;
      ctx.setTransform(scale, 0, 0, scale,
        (1 - scale) * source.width / 2 - x, (1 - scale) * source.height / 2 - y);
      ctx.globalAlpha = opacity;
      ctx.drawImage(layer.image, layer.bounds.x, layer.bounds.y);
    });
    // Only the text region changes; the rest of the GPU texture stays cached.
    renderer.uploadText();
  }

  function projectPoint(x, y) {
    const u = x / screenWidth * 2 - 1;
    const v = 1 - y / screenHeight * 2;
    const distance = 3.7 - effects.curvature * (2 - u*u - v*v);
    return {
      x: (u * 3.4 / distance + 1) * screenWidth / 2,
      y: (1 - v * 3.4 / distance) * screenHeight / 2
    };
  }

  function bounce(position, velocity, delta, length, inset) {
    const span = 1 - 2 * inset;
    if (span <= 0) return [.5, velocity];
    const offset = Math.max(0, Math.min(span, position - inset));
    const next = offset + velocity * delta / length;
    if (next >= 0 && next <= span) return [inset + next, velocity];
    // Fold the path at the edges so each bounce preserves the full frame's travel.
    const period = 2 * span;
    const remainder = next % period;
    const phase = remainder < 0 ? remainder + period : remainder;
    return phase <= span ? [inset + phase, velocity] : [inset + period - phase, -velocity];
  }

  function updateSocialLinks(now, layoutChanged = false) {
    if (!screenWidth || !screenHeight) return;
    const advance = !reducedMotion.matches && now + .1 >= nextSocialFrame;
    if (!advance && !layoutChanged) return;
    const delta = advance && nextSocialFrame ? socialFrameInterval / 1000 : 0;
    if (advance) {
      // Keep the 24 fps cadence even when frames fall between display refreshes.
      const late = nextSocialFrame ? Math.max(0, now - nextSocialFrame) : 0;
      nextSocialFrame = now + socialFrameInterval - late % socialFrameInterval;
    }
    const rendered = surface.classList.contains('is-rendered');
    for (const logo of socialLinks) {
      const { link } = logo;
      const pinned = link.matches(':focus-visible, :active') || (canHover.matches && link.matches(':hover'));
      const step = pinned ? 0 : delta;
      [logo.x, logo.vx] = bounce(logo.x, logo.vx, step, screenWidth, socialInsetX);
      [logo.y, logo.vy] = bounce(logo.y, logo.vy, step, screenHeight, socialInsetY);
      const x = logo.x * screenWidth;
      const y = logo.y * screenHeight;
      const point = rendered ? projectPoint(x, y) : { x, y };
      link.style.left = `${point.x}px`;
      link.style.top = `${point.y}px`;
    }
  }

  function projectPhysicsPoint(x, y) {
    const point = projectPoint(x, y);
    return [point.x, point.y];
  }

  function unprojectPhysicsPoint(x, y) {
    const u = x / screenWidth * 2 - 1;
    const v = y / screenHeight * 2 - 1;
    const distance = 3.7 - 2 * effects.curvature;
    // Invert the radial CRT warp before applying the drag to the scene.
    const discriminant = 3.4 ** 2 - 4 * effects.curvature * distance * (u * u + v * v);
    const scale = 2 * distance / (3.4 + Math.sqrt(Math.max(0, discriminant)));
    return [(u * scale + 1) * screenWidth / 2, (v * scale + 1) * screenHeight / 2];
  }

  function draw() {
    layoutDirty = true;
    requestRender();
  }

  function* measureWords(node, range) {
    for (const match of node.textContent.matchAll(/\S+/g)) {
      let index = match.index;
      range.setStart(node, index);
      range.setEnd(node, index + match[0].length);
      const rects = range.getClientRects();
      if (rects.length === 1) {
        yield { text: match[0], index, rect: rects[0] };
      } else if (rects.length) {
        // A hyphenated word can cross lines in the native list. Its enclosing
        // rectangle would put the entire word halfway between those lines.
        for (const text of match[0]) {
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          yield { text, index, rect: range.getBoundingClientRect() };
          index += text.length;
        }
      }
    }
  }

  function measureScene() {
    // Measure ordinary HTML first; it also remains the complete fallback display.
    surface.classList.remove('is-rendered');
    controls.forEach(control => { control.style.transform = ''; });
    closeButton.style.translate = '';
    geometryDirty = true;
    const rendered = !!renderer && !compact.matches;
    canvas.hidden = !rendered;
    screenWidth = surface.clientWidth;
    screenHeight = surface.clientHeight;
    headingLift = changelogButton.hidden ? 0 : panel.offsetTop - screenHeight * .1;
    for (const label of labels) label.style.translate = changelog.hidden ? '' : `0 ${-headingLift}px`;
    const logoRadius = (socialLinks[0]?.link.offsetWidth ?? 0) / 2;
    // Keep the whole tile inside the glass, including at the rounded corners.
    const glassInset = rendered ? .12 : .08;
    socialInsetX = Math.min(.5, glassInset + logoRadius / screenWidth);
    socialInsetY = Math.min(.5, glassInset + logoRadius / screenHeight);
    physics?.resize(screenWidth, screenHeight, rendered);
    if (!rendered) return;
    if (!screenWidth || !screenHeight) return;
    if (!renderer.resize(screenWidth, screenHeight)) { useTextDisplay(); return; }
    if (source.width !== canvas.width) source.width = canvas.width;
    if (source.height !== canvas.height) source.height = canvas.height;
    const origin = surface.getBoundingClientRect();
    content.classList.add('is-measuring');
    const viewport = changelog.getBoundingClientRect();
    changelogBounds = changelog.hidden ? null : {
      x: viewport.left - origin.left, width: viewport.width,
      top: viewport.top - origin.top, bottom: viewport.bottom - origin.top
    };
    const scroll = changelog.scrollTop;
    branchLines = [...branchElements].map(element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top,
        width: rect.width, height: rect.height, color: getComputedStyle(element).backgroundColor,
        step: typingByElement.get(element) };
    });
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    textRuns = [];
    changelogRuns = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const element = node.parentElement;
      if (element.closest('[hidden]')) continue;
      const inLog = changelog.contains(element);
      const style = getComputedStyle(element);
      const word = typingByElement.get(element);
      const decoration = word ? getComputedStyle(element.parentElement) : style;
      const size = parseFloat(style.fontSize);
      textContext.font = style.font;
      const metrics = textContext.measureText('Mg');
      const ascent = metrics.fontBoundingBoxAscent ?? size * .9;
      const descent = metrics.fontBoundingBoxDescent ?? size * .22;
      for (const { text, index, rect } of measureWords(node, range)) {
        if (!rect.width || !rect.height) continue;
        const top = rect.top - origin.top + (inLog ? scroll : 0);
        const run = { text, font: style.font,
          spacing: style.letterSpacing === 'normal' ? '0px' : style.letterSpacing,
          color: style.color, normalColor: style.color, x: rect.left - origin.left,
          y: top + (rect.height - ascent - descent) / 2 + ascent, top, bottom: top + rect.height,
          width: rect.width };
        if (inLog) {
          run.bullet = element.tagName === 'LI' && index === 0;
          changelogRuns.push(run);
          continue;
        }
        textRuns.push({ ...run, underline: decoration.textDecorationLine.includes('underline'), word,
          control: element.closest('a, button'), projectName: !!element.closest('.project-name'),
          detail: panel.contains(element) });
      }
    }
    controlBounds = controls.filter(control => !control.closest('[hidden]')).map(control => {
      const rect = control.getBoundingClientRect();
      return { control, x: rect.left - origin.left, y: rect.top - origin.top,
        width: rect.width, height: rect.height, detail: panel.contains(control) };
    });
    content.classList.remove('is-measuring');
    prepareTextLayers();
    buildBackground();
    decorationsDirty = sceneDirty = geometryDirty = true;
    surface.classList.add('is-rendered');
  }

  function updateDecorations() {
    const style = getComputedStyle(document.documentElement);
    const muted = style.getPropertyValue('--muted').trim();
    const phosphor = style.getPropertyValue('--phosphor').trim();
    for (const run of textRuns) {
      if (!run.control) continue;
      const hovered = run.control.matches(':hover');
      const focused = run.control.matches(':focus-visible');
      const closeControl = run.control === closeButton;
      const underline = run.projectName
        ? hovered || focused || run.control.getAttribute('aria-expanded') === 'true'
        : closeControl ? focused : run.control === (changelog.hidden ? link : changelogButton);
      const color = closeControl ? (hovered ? phosphor : muted) : run.normalColor;
      if (run.underline === underline && run.color === color) continue;
      run.underline = underline;
      run.color = color;
      textLayers[run.detail ? 1 : 0].dirty = true;
      sceneDirty = true;
    }
  }

  function decorate() {
    decorationsDirty = true;
    requestRender();
  }

  function positionControls() {
    site.style.setProperty('--depth', depth);
    site.style.setProperty('--changelog', changelogProgress);
    description.style.opacity = descriptionOpacity;
    changelog.style.opacity = logOpacity;
    for (const label of labels) label.style.opacity = labelOpacity;
    // Only Close travels between the two layouts. The labels are measured in place.
    closeY = -headingLift * smoothstep(Math.min(1, 2 * changelogTime));
    closeButton.style.translate = `0 ${closeY}px`;
    if (!renderer || compact.matches) return;
    // Match native hit targets to both the plane's depth and the curved glass.
    for (const bounds of controlBounds) {
      const { control, width: originalWidth, height: originalHeight } = bounds;
      if (!originalWidth || !originalHeight) continue;
      const { scale } = plane(bounds.detail);
      const x = screenWidth / 2 + (bounds.x - screenWidth / 2) * scale;
      const y = screenHeight / 2 + (bounds.y + (control === closeButton ? closeY : 0) - screenHeight / 2) * scale;
      const scaledWidth = originalWidth * scale;
      const points = [[x, y], [x + scaledWidth, y], [x, y + originalHeight * scale],
        [x + scaledWidth, y + originalHeight * scale]].map(([left, top]) => projectPoint(left, top));
      const left = Math.min(...points.map(point => point.x));
      const top = Math.min(...points.map(point => point.y));
      const width = Math.max(...points.map(point => point.x)) - left;
      const height = Math.max(...points.map(point => point.y)) - top;
      control.style.transformOrigin = 'top left';
      control.style.transform = `translate(${(left - x) / scale}px, ${(top - y) / scale}px) scale(${width / scaledWidth}, ${height / (originalHeight * scale)})`;
    }
  }

  function movePlanes(target) {
    transition = { from: depth, target, started: performance.now(),
      duration: reducedMotion.matches ? 0 : 520 * Math.abs(target - depth) };
    requestRender();
  }

  function setChangelog(open) {
    if (changelogOpen === open) return;
    changelogOpen = open;
    changelogButton.setAttribute('aria-expanded', String(open));
    description.inert = socials.inert = open;
    changelog.inert = !open;
    if (open) {
      loadChangelog(changelog);
      link.setAttribute('aria-label', 'Suwa description');
    } else {
      link.removeAttribute('aria-label');
      if (active) link.focus({ preventScroll: true });
    }
    const target = Number(open);
    changelogTransition = { from: changelogTime, target, started: performance.now(),
      duration: changelogDuration * Math.abs(target - changelogTime) };
    requestRender();
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  function setChangelogTime(t) {
    changelogTime = t;
    changelogProgress = smoothstep(t);
    // Give each block the full half-transition to fade at a steady rate.
    descriptionOpacity = Math.max(0, 1 - 2 * t);
    logOpacity = Math.max(0, 2 * t - 1);
  }

  function updateChangelog(now) {
    if (!changelogTransition) return;
    const { from, target, started, duration } = changelogTransition;
    const t = duration && !reducedMotion.matches ? Math.max(0, Math.min(1, (now - started) / duration)) : 1;
    setChangelogTime(from + (target - from) * t);

    // Swap while both blocks are invisible. Keep the outgoing underline and
    // size until then, and measure the archive only when it becomes visible.
    const progress = changelogOpen ? changelogTime : 1 - changelogTime;
    const incoming = progress >= .5;
    const showLog = incoming ? changelogOpen : !changelogOpen;
    if (showLog !== heading.classList.contains('is-changelog')) {
      if (active) finishTyping();
      changelog.hidden = !showLog;
      heading.classList.toggle('is-changelog', showLog);
      if (showLog) {
        changelog.scrollTop = 0;
        changelog.focus({ preventScroll: true });
      }
      layoutDirty = true;
    }
    labelOpacity = incoming ? 1 : 1 - 2 * progress;
    if (incoming) {
      // Type both labels concurrently at full strength in their final positions.
      const elapsed = (progress - .5) * changelogDuration;
      const count = Math.floor(elapsed / labelCharacterInterval);
      for (const label of labels) {
        const step = typingByElement.get(label.firstElementChild);
        revealStep(step, !active || t === 1 ? step.length : Math.min(step.length, count));
      }
    }
    geometryDirty = sceneDirty = textLayers[1].dirty = true;
    if (t === 1) changelogTransition = null;
  }

  function updateTransition(now) {
    if (!transition) return;
    const { from, target, started, duration } = transition;
    const progress = duration ? Math.max(0, Math.min(1, (now - started) / duration)) : 1;
    depth = from + (target - from) * (1 - Math.pow(1 - progress, 3));
    geometryDirty = sceneDirty = true;
    if (progress === 1) {
      transition = null;
      if (!target) {
        panel.hidden = true;
        layoutDirty = true;
      }
    }
  }

  function stopEffects() {
    cancelAnimationFrame(frameId);
    frameId = 0;
    nextFrame = lastTick = nextSocialFrame = 0;
    site.dataset.effectsPaused = 'true';
  }

  function useTextDisplay() {
    stopEffects();
    renderer = null;
    surface.classList.remove('is-rendered');
    canvas.hidden = true;
    controls.forEach(control => { control.style.transform = ''; });
    draw();
    startEffects();
  }

  function startEffects() {
    stopEffects();
    if (!inView || document.hidden) {
      physics?.stop();
    }
    syncVideo();
    site.dataset.effectsPaused = String(reducedMotion.matches || document.hidden || !inView);
    requestRender();
  }

  function requestRender() {
    if (!frameId && !document.hidden && inView) frameId = requestAnimationFrame(renderFrame);
  }

  function renderFrame(now) {
    frameId = 0;
    if (document.hidden || !inView) return;
    const interval = 1000 / (renderer && !compact.matches ? 30 : 60);
    if (nextFrame && now + .1 < nextFrame) {
      updateSocialLinks(now);
      requestRender();
      return;
    }
    // Retain the deadline remainder instead of drifting below the target rate.
    nextFrame = nextFrame ? now + interval - Math.max(0, now - nextFrame) % interval : now + interval;
    if (lastTick && !reducedMotion.matches) elapsed += (now - lastTick) / 1000;
    lastTick = now;
    updateTyping(now);
    updateTransition(now);
    updateChangelog(now);
    const layoutChanged = layoutDirty;
    if (layoutChanged) {
      layoutDirty = false;
      measureScene();
    }
    const rendered = !!renderer && !compact.matches;
    updateSocialLinks(now, layoutChanged);
    if (decorationsDirty) {
      decorationsDirty = false;
      if (rendered) updateDecorations();
    }
    if (geometryDirty) {
      geometryDirty = false;
      positionControls();
    }
    if (sceneDirty) {
      sceneDirty = false;
      if (rendered) buildText();
    }
    const amount = videoAmount(now);
    surface.style.setProperty('--video-amount', amount);
    const physicsOpacity = reducedMotion.matches && active ? 0 : (1 - amount) * (1 - changelogProgress);
    physics?.setVisible(physicsOpacity > 0);
    physics?.setClawActive(!active);
    if (physics?.update(now) && rendered) renderer.uploadPhysics();
    if (rendered && screenWidth && screenHeight) {
      if (!renderer.paint(amount, physicsOpacity)) { useTextDisplay(); return; }
    }
    if (typing || transition || changelogTransition || layoutDirty || sceneDirty || physics?.moving ||
        (!reducedMotion.matches && (socialLinks.length || rendered || amount !== videoFade.to))) requestRender();
    else nextFrame = lastTick = 0;
  }

  function close(returnFocus = true) {
    const previous = active;
    active = null;
    setChangelog(false);
    syncVideo();
    main.inert = false;
    panel.inert = true;
    site.dataset.open = 'false';
    projects.forEach(project => project.button.setAttribute('aria-expanded', 'false'));
    status.textContent = '';
    startTyping(main);
    if (returnFocus) previous?.button.focus({ preventScroll: true });
    draw();
    movePlanes(0);
  }

  function open(project) {
    if (active === project) { close(false); return; }
    active = project;
    changelogTransition = null;
    setChangelogTime(0);
    labelOpacity = 1;
    heading.classList.remove('is-changelog');
    changelog.hidden = true;
    changelogButton.hidden = project !== projects.get('suwa');
    link.textContent = project.name;
    link.href = project.url;
    description.textContent = project.description;
    panel.hidden = false;
    panel.inert = false;
    main.inert = true;
    site.dataset.open = 'true';
    projects.forEach(item => item.button.setAttribute('aria-expanded', String(item === project)));
    startTyping(panel, project);
    draw();
    movePlanes(1);
    startEffects();
    link.focus({ preventScroll: true });
    status.textContent = project.name + ' description opened.';
  }

  // Keep ordinary links in the HTML so navigation also works without JavaScript.
  document.querySelectorAll('a[data-project]').forEach(anchor => {
    const project = { name: anchor.querySelector('.project-name').textContent,
      url: anchor.href, description: anchor.dataset.description, video: anchor.dataset.video };
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'project-trigger';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', panel.id);
    button.append(...anchor.childNodes);
    project.button = button;
    projects.set(anchor.dataset.project, project);
    button.addEventListener('click', () => open(project));
    anchor.replaceWith(button);
  });

  closeButton.addEventListener('click', () => close());
  changelogButton.addEventListener('click', () => setChangelog(true));
  link.addEventListener('click', event => {
    if (!changelogOpen && changelog.hidden) return;
    event.preventDefault();
    setChangelog(false);
  });
  new MutationObserver(() => {
    if (!changelog.hidden) draw();
  }).observe(changelog, { childList: true, subtree: true });
  changelog.addEventListener('scroll', () => {
    textLayers[1].dirty = sceneDirty = true;
    requestRender();
  });
  controls = [...content.querySelectorAll('a, button')];
  controls.forEach(control => {
    control.addEventListener('pointerenter', decorate);
    control.addEventListener('pointerleave', decorate);
  });
  content.addEventListener('focusin', decorate);
  content.addEventListener('focusout', decorate);

  renderer = createRenderer();
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      close();
      return;
    }
    if (event.defaultPrevented || active || !inView || document.hidden || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target.closest?.('input, select, textarea, [contenteditable]')) return;
    if (event.key === ' ' && target.closest?.('button, [role="button"]')) return;
    if (physics?.handleClawKey(event.key, true, event.repeat)) event.preventDefault();
  });
  window.addEventListener('keyup', event => {
    if (physics?.handleClawKey(event.key, false)) event.preventDefault();
  });
  window.addEventListener('blur', () => physics?.clearClawKeys());
  new ResizeObserver(draw).observe(surface);
  new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    startEffects();
  }).observe(surface);
  compact.addEventListener('change', () => { draw(); startEffects(); });
  reducedMotion.addEventListener('change', () => { finishTyping(); movePlanes(active ? 1 : 0); startEffects(); });
  document.addEventListener('visibilitychange', startEffects);
  // Keep the readable CSS display for this page visit after a GPU failure.
  // Recreating the same failing renderer can otherwise blink indefinitely.
  canvas.addEventListener('webglcontextlost', useTextDisplay);
  startTyping(main);
  draw();
})();
