import { useEffect, useRef } from "react";

/**
 * The pricing page's background: one searchlight moving slowly over a huge, angled front
 * page (WebGL, from marketing/pricing/template.html). It pauses off screen, is a still
 * picture under prefers-reduced-motion, and without WebGL the gradient behind it shows.
 */

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";

const FRAGMENT = `precision highp float;uniform vec2 r;uniform float t,h;uniform sampler2D m;
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec4 k=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+vec2(1,1),vec2(127.1,311.7))))*43758.5453);return mix(mix(k.x,k.y,f.x),mix(k.z,k.w,f.x),f.y);}
void main(){vec2 s=vec2(gl_FragCoord.x,r.y-gl_FragCoord.y);vec2 q=(s-vec2(r.x*.5,h*.42))/h;q.y=-q.y;
 float a=-.42,b=.62;vec3 d=normalize(vec3(q,-1.25));
 d=vec3(cos(a)*d.x-sin(a)*d.y,sin(a)*d.x+cos(a)*d.y,d.z);d=vec3(d.x,cos(b)*d.y-sin(b)*d.z,sin(b)*d.y+cos(b)*d.z);
 float z=-1.15/min(d.z,-.12);vec2 u=d.xy*z;u=vec2(u.x*.42+.5,.245-(u.y-.75)*.235);u.y+=t*.0022;
 float ink=1.-texture2D(m,vec2(clamp(u.x,0.,1.),fract(u.y))).r;float on=step(0.,u.x)*step(u.x,1.);
 float sw=sin(t*.16)*.16,sl=.82+.1*sin(t*.11);vec2 o=vec2(.98+sw*.4,.62);vec2 ax=normalize(vec2(-1.,-sl));vec2 v=q-o;float l=dot(v,ax),e=abs(dot(v,vec2(-ax.y,ax.x)));
 float w=.10+max(l,0.)*.17;float beam=smoothstep(w,w*.42,e)*smoothstep(-.25,.15,l);float halo=exp(-e*e/(w*w*3.2))*smoothstep(-.4,.3,l);
 float fall=1./(1.+l*l*.28);float dust=.86+.28*n(q*7.+vec2(t*.05,-t*.03));
 vec3 paper=mix(vec3(1.,.105,.13),vec3(.33,.0,.015),ink*.9);vec3 dark=mix(vec3(.105,.012,.016),vec3(.02,.002,.003),ink);
 vec3 col=mix(vec3(.02,.002,.004),dark,on);col=mix(col,mix(vec3(.62,.03,.05),paper,on),beam*fall*dust*.96);col+=vec3(.42,.02,.035)*halo*fall*(1.-beam)*.62;
 float fy=s.y/r.y;col*=1.-smoothstep(.66,1.,fy)*.97;float gr=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;gl_FragColor=vec4(col+gr*.022,1.);}`;

const SERIF = '"Playfair Display",Georgia,serif';

/** The front page the light passes over, drawn in black on white. */
function paintFrontPage(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const bar = (x: number, y: number, w: number, h: number) => g.fillRect(x, y, w, h);
  const column = (x: number, y: number, w: number, lines: number) => {
    for (let i = 0; i < lines; i++) bar(x, y + i * 19, i === lines - 1 ? w * 0.55 : w, 8);
  };
  const say = (text: string, x: number, y: number, w: number, px: number, maxStretch = 1.15) => {
    g.font = `900 ${px}px ${SERIF}`;
    g.save();
    g.translate(x, y);
    g.scale(Math.min(maxStretch, w / g.measureText(text).width), 1);
    g.fillText(text, 0, 0);
    g.restore();
  };
  const shop = (x: number, y: number, w: number, h: number) => {
    g.save();
    g.translate(x, y);
    g.scale(w / 640, h / 300);
    g.fillStyle = "#888";
    bar(0, 0, 640, 300);
    g.fillStyle = "#000";
    bar(90, 70, 460, 230);
    g.fillStyle = "#fff";
    bar(118, 146, 150, 112);
    bar(372, 146, 150, 112);
    bar(288, 146, 64, 154);
    for (let i = 0; i < 11; i++) {
      g.fillStyle = i % 2 ? "#444" : "#fff";
      g.beginPath();
      g.moveTo(78 + i * 44, 70);
      g.lineTo(122 + i * 44, 70);
      g.lineTo(122 + i * 44, 114);
      g.arc(100 + i * 44, 114, 22, 0, Math.PI);
      g.fill();
    }
    g.restore();
    g.fillStyle = "#000";
  };

  g.fillStyle = "#fff";
  bar(0, 0, 1024, 2048);
  g.fillStyle = "#000";
  say("News", 40, 262, 944, 300, Infinity);
  bar(40, 300, 944, 16);
  bar(40, 326, 944, 4);
  say("We’re open.", 40, 530, 944, 215);
  shop(40, 580, 620, 360);
  say("Doors at 8", 700, 650, 284, 76);
  column(700, 690, 284, 14);
  bar(40, 980, 944, 5);
  say("New this spring", 40, 1130, 944, 160);
  for (const x of [40, 363, 686]) column(x, 1180, 298, 15);
  bar(40, 1490, 944, 5);
  say("Meet the", 40, 1610, 440, 120);
  say("new chef", 40, 1725, 440, 120);
  column(40, 1765, 440, 14);
  shop(520, 1530, 464, 300);
  column(520, 1850, 464, 10);
}

/** Starts the picture on `canvas`; returns the clean-up. Does nothing without WebGL. */
function start(canvas: HTMLCanvasElement): (() => void) | undefined {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: true });
  const program = gl?.createProgram();
  if (!gl || !program) return;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const uSize = gl.getUniformLocation(program, "r");
  const uTime = gl.getUniformLocation(program, "t");
  const uHeight = gl.getUniformLocation(program, "h");

  const page = document.createElement("canvas");
  page.width = 1024;
  page.height = 2048;
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  const upload = () => {
    paintFrontPage(page);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  };

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let seconds = 4;
  let frame = 0;
  let visible = true;
  let stopped = false;
  const draw = () => {
    gl.uniform1f(uTime, seconds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    const density = Math.min(window.devicePixelRatio || 1, w < 700 ? 1 : 1.5);
    canvas.width = w * density;
    canvas.height = h * density;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uSize, canvas.width, canvas.height);
    gl.uniform1f(uHeight, Math.min(950, h) * density);
    draw();
  };

  // About 30 frames a second is enough for a slow light. Runs only on screen, never when calm.
  let last = 0;
  const tick = (now: number) => {
    if (last === 0) last = now;
    if (now - last > 30) {
      seconds += Math.min(now - last, 100) / 1000;
      last = now;
      draw();
    }
    frame = requestAnimationFrame(tick);
  };
  const update = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (visible && !calm.matches && !stopped) frame = requestAnimationFrame(tick);
  };

  upload();
  resize();
  document.fonts?.load(`900 300px ${SERIF}`).then(() => {
    if (stopped) return;
    upload();
    draw();
  }, () => undefined);
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  const sight = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  });
  sight.observe(canvas);
  calm.addEventListener("change", update);

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    sizes.disconnect();
    sight.disconnect();
    calm.removeEventListener("change", update);
  };
}

export function PricingBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? start(ref.current) : undefined), []);
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 -z-10 bg-[linear-gradient(115deg,#000_20%,#c20f16_48%,#ff2b33_54%,#000_78%)] after:absolute after:inset-x-0 after:bottom-0 after:h-1/3 after:bg-gradient-to-t after:from-black"
    >
      <canvas ref={ref} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
