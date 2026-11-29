var y={MOTION:1,BUTTON:2,SCROLL:3,KEY:4,RELEASE:5,KEYFRAME:6,SWIPE:7,PINCH:8,PING:9,TOUCH:10},v={BEGIN:0,UPDATE:1,END:2,CANCEL:3},T={DOWN:0,MOTION:1,UP:2,CANCEL:3},b=[272,274,273,275,276],g={Escape:1,Digit1:2,Digit2:3,Digit3:4,Digit4:5,Digit5:6,Digit6:7,Digit7:8,Digit8:9,Digit9:10,Digit0:11,Minus:12,Equal:13,Backspace:14,Tab:15,KeyQ:16,KeyW:17,KeyE:18,KeyR:19,KeyT:20,KeyY:21,KeyU:22,KeyI:23,KeyO:24,KeyP:25,BracketLeft:26,BracketRight:27,Enter:28,ControlLeft:29,KeyA:30,KeyS:31,KeyD:32,KeyF:33,KeyG:34,KeyH:35,KeyJ:36,KeyK:37,KeyL:38,Semicolon:39,Quote:40,Backquote:41,ShiftLeft:42,Backslash:43,KeyZ:44,KeyX:45,KeyC:46,KeyV:47,KeyB:48,KeyN:49,KeyM:50,Comma:51,Period:52,Slash:53,ShiftRight:54,NumpadMultiply:55,AltLeft:56,Space:57,CapsLock:58,F1:59,F2:60,F3:61,F4:62,F5:63,F6:64,F7:65,F8:66,F9:67,F10:68,NumLock:69,ScrollLock:70,Numpad7:71,Numpad8:72,Numpad9:73,NumpadSubtract:74,Numpad4:75,Numpad5:76,Numpad6:77,NumpadAdd:78,Numpad1:79,Numpad2:80,Numpad3:81,Numpad0:82,NumpadDecimal:83,IntlBackslash:86,F11:87,F12:88,IntlRo:89,NumpadEnter:96,ControlRight:97,NumpadDivide:98,PrintScreen:99,AltRight:100,Home:102,ArrowUp:103,PageUp:104,ArrowLeft:105,ArrowRight:106,End:107,ArrowDown:108,PageDown:109,Insert:110,Delete:111,NumpadEqual:117,Pause:119,NumpadComma:121,IntlYen:124,MetaLeft:125,MetaRight:126,ContextMenu:127,F13:183,F14:184,F15:185,F16:186,F17:187,F18:188,F19:189,F20:190,F21:191,F22:192,F23:193,F24:194};function S(a,t,e,i,s=!1){let o=new DataView(new ArrayBuffer(12));return o.setUint8(0,a),o.setUint8(1,t?1:0),s?o.setUint32(4,e>>>0,!0):o.setFloat32(4,Number.isFinite(e)?e:0,!0),o.setFloat32(8,Number.isFinite(i)?i:0,!0),o.buffer}function V(a,t){return S(y.MOTION,0,Math.min(1,Math.max(0,a)),Math.min(1,Math.max(0,t)))}function q(a,t){return S(y.BUTTON,a,t,0,!0)}function Y(a,t,e,i=0){let s=S(y.SCROLL,a,t,e),o=Math.min(65535,Math.max(0,Math.round(i)));return new DataView(s).setUint16(2,o,!0),s}function $(a,t,e,i,s=0){let o=new DataView(new ArrayBuffer(12));return o.setUint8(0,y.TOUCH),o.setUint8(1,a&255),o.setUint8(2,t&255),o.setUint8(3,Math.min(255,Math.max(0,Math.round(s)))),o.setFloat32(4,Math.min(1,Math.max(0,Number.isFinite(e)?e:0)),!0),o.setFloat32(8,Math.min(1,Math.max(0,Number.isFinite(i)?i:0)),!0),o.buffer}function X(a,t){return S(y.KEY,a,t,0,!0)}function G(){return S(y.RELEASE,0,0,0)}function _(){return S(y.KEYFRAME,0,0,0)}function Q(a){return S(y.PING,0,a,0,!0)}function R(a,t,e,i){let s=a===y.PINCH?4:2,o=new DataView(new ArrayBuffer(4+4*s));o.setUint8(0,a),o.setUint8(1,t),o.setUint8(2,e);for(let n=0;n<s;n++){let r=a===y.PINCH&&n===0?1:0;o.setFloat32(4+4*n,i[n]??r,!0)}return o.buffer}function j(a){if(a.byteLength<13)return null;let t=new Uint8Array(a);if(t[0]!==1)return null;let e=t[1]===1,i=(t[2]|t[3]<<8)/10,s=Math.round(new DataView(a).getFloat64(4,!0)*1e3);return{key:e,serverMs:i,timestampUs:s,payload:t.subarray(12)}}var ct=/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;function O(a,t,e){let i=e??(typeof globalThis<"u"&&"location"in globalThis&&globalThis.location?.href?globalThis.location.href:"https://localhost/"),s=(a??"").trim();s?!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)&&!s.startsWith("/")&&(s=(i.startsWith("http:")?"http://":"https://")+s):s=i;let o=new URL(s,i);o.protocol==="ws:"?o.protocol="http:":o.protocol==="wss:"&&(o.protocol="https:");let n=o.pathname.replace(/\/+$/,"");n=n.replace(/\/(?:ws|index\.html|api\/info)$/,"");let r=`${o.origin}${n}`,l=`${r}/api/info`,c=o.protocol==="https:"?"wss:":"ws:",d=new URL(`${c}//${o.host}${n}/ws`),u=["proscenium.v2"],h=!1,f=t?.trim()??"";return f&&(ct.test(f)?u.push(`auth.${f}`):(d.searchParams.set("token",f),h=!0)),{httpBase:r,infoUrl:l,wsUrl:d.toString(),origin:o.origin,wsProtocols:u,queryAuthUsed:h}}function C(a,t,e){return Math.min(e,Math.max(t,a))}function Z(a){let t=Math.max(1,a.width),e=Math.max(1,a.height),i=(a.segments??[]).map(n=>({...n}));if(i.length===2){let[n,r]=i;if(n&&r){if(r.top>=n.top+n.height-12||n.top>=r.top+r.height-12){let l=n.top<=r.top?n:r;return{posture:"fold-tabletop",segments:i,compact:!1,foldSplitY:Math.round(l.top+l.height)}}if(r.left>=n.left+n.width-12||n.left>=r.left+r.width-12)return{posture:"fold-book",segments:i,compact:!1}}}let s=e/t;return!!a.coarsePointer||t<=960?t<=520&&s>=1.35?{posture:"mobile-cover",segments:i,compact:!0}:{posture:"mobile-unfolded",segments:i,compact:e<500}:{posture:"desktop",segments:i,compact:!1}}function J(a,t){return t==="desktop"?{posture:"desktop",segments:[],compact:!1}:t==="mobile"?a.posture==="fold-tabletop"||a.posture==="fold-book"?a:{posture:a.compact?"mobile-cover":"mobile-unfolded",segments:a.segments,compact:a.compact}:a}function ut(a,t,e){let i=a;switch(i==="auto"&&(!!e?.saveData||e?.effectiveType==="slow-2g"||e?.effectiveType==="2g"||e?.effectiveType==="3g"||typeof e?.downlinkMbps=="number"&&e.downlinkMbps>0&&e.downlinkMbps<3?i="cellular":i="crisp"),i){case"cellular":return{maxWidth:1280,maxHeight:1280,fps:30,bitrate:2e3,maxScale:1.5};case"balanced":return{maxWidth:1920,maxHeight:1600,fps:60,bitrate:6e3,maxScale:2};default:{if(a==="auto"&&t!=="desktop"){let s=t==="mobile-cover";return{maxWidth:s?1600:1920,maxHeight:1600,fps:60,bitrate:s?3500:4500,maxScale:1.75}}return{maxWidth:2560,maxHeight:1600,fps:60,bitrate:t==="desktop"?16e3:8e3,maxScale:2.5}}}}function ht(a,t=2.5){let e=C(Number.isFinite(a)?a:1,1,t);return C(Math.round(e*4)/4,1,t)}function tt(a){let t=ut(a.quality,a.posture,a.net);if(a.fit!=="match")return{maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:t.bitrate};let e=C(Math.round(a.width),320,3840),i=C(Math.round(a.height),320,2160),s=ht(a.dpr,t.maxScale);for(;s>1&&(Math.round(e*s)>t.maxWidth||Math.round(i*s)>t.maxHeight);)s=Math.max(1,s-.25);return{width:e,height:i,scale:s,maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:t.bitrate}}var K={ctrl:g.ControlLeft,alt:g.AltLeft,super:g.MetaLeft,shift:g.ShiftLeft},A=class{states={ctrl:"off",alt:"off",super:"off",shift:"off"};sendKey;onChange;constructor(t,e){this.sendKey=t,this.onChange=e}getStates(){return{...this.states}}hasActive(){return Object.values(this.states).some(t=>t!=="off")}hasNonShiftActive(){return this.states.ctrl!=="off"||this.states.alt!=="off"||this.states.super!=="off"}isShiftActive(){return this.states.shift!=="off"}isActive(t){return this.states[t]!=="off"}cycle(t){let e=this.states[t],i=e==="off"?"oneshot":e==="oneshot"?"locked":"off";this.states[t]=i;let s=K[t];return e==="off"&&i!=="off"?this.sendKey(!0,s):e!=="off"&&i==="off"&&this.sendKey(!1,s),this.onChange?.(this.getStates()),i}consumeOneshot(){let t=!1;for(let e of Object.keys(this.states))this.states[e]==="oneshot"&&(this.states[e]="off",this.sendKey(!1,K[e]),t=!0);t&&this.onChange?.(this.getStates())}clearAll(){let t=!1;for(let e of Object.keys(this.states))this.states[e]!=="off"&&(this.states[e]="off",this.sendKey(!1,K[e]),t=!0);t&&this.onChange?.(this.getStates())}},pt=220,N=8,ft=16,D=class{mode="trackpad";swipeWheelMode=!1;localZoomActive=!1;heldKeys=new Set;metaHeldKeys=new Set;touches=new Map;transport;getRect;getStreamSize;getLogicalSize;cursorX=.5;cursorY=.5;gesture=null;directButtonDown=!1;directScrolling=!1;directDragging=!1;directLongPressTimer=null;lastDirectTap=null;scrollAxisLock="none";scrollSent=!1;lastScrollAt=0;multiScrollOriginX=0;multiScrollOriginY=0;touchSlots=new Map;lastTouchAt=0;trackpadDragging=!1;lastTapAt=-1/0;singleTouchMoved=!1;multiTouchDownAt=0;multiTouchMaxFingers=0;multiTouchMoved=!1;wheelGesture=null;safariAngle=0;constructor(t){this.transport=t.transport,this.getRect=t.getRect,this.getStreamSize=t.getStreamSize,this.getLogicalSize=t.getLogicalSize,t.mode&&(this.mode=t.mode)}getMode(){return this.mode}setMode(t){this.mode!==t&&(this.cancelTouches(),this.mode=t,this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,t==="trackpad"))}setSwipeWheelMode(t){this.swipeWheelMode=t}setLocalZoomActive(t){this.localZoomActive=t}getVirtualCursor(){return{x:this.cursorX,y:this.cursorY}}clamp01(t){return Math.min(1,Math.max(0,t))}toNormalized(t,e){let i=this.getRect(),s=this.clamp01((t-i.left)/(i.width||1)),o=this.clamp01((e-i.top)/(i.height||1));return[s,o]}toStreamDelta(t,e){let i=this.getRect(),s=this.getStreamSize(),o=s.width||i.width||1,n=s.height||i.height||1;return[t*o/(i.width||1),e*n/(i.height||1)]}cancelGesture(t){if(!this.gesture)return;let e=this.gesture;this.gesture=null,e.kind==="swipe"?this.transport.sendSwipe(t?v.CANCEL:v.END,e.fingers):e.kind==="pinch"&&!this.localZoomActive&&this.transport.sendPinch(t?v.CANCEL:v.END,e.fingers)}measureTouches(){let t=[...this.touches.values()],e=Math.max(1,t.length),i=0,s=0;for(let c of t)i+=c.x,s+=c.y;let o=t[0],n=t[1],r=o&&n?Math.hypot(n.x-o.x,n.y-o.y):0,l=o&&n?Math.atan2(n.y-o.y,n.x-o.x)*180/Math.PI:0;return{x:i/e,y:s/e,distance:r,angle:l,fingers:t.length}}clearDirectTimer(){this.directLongPressTimer!==null&&(clearTimeout(this.directLongPressTimer),this.directLongPressTimer=null)}toLogicalScrollDelta(t,e){let i=this.getRect(),s=this.getLogicalSize?.();if(s&&s.width>0&&s.height>0&&i.width>0&&i.height>0){let o=Math.min(2.4,Math.max(1,s.width/i.width)),n=Math.min(2.4,Math.max(1,s.height/i.height));return[t*o,e*n]}return[t,e]}resolveAxisLock(t,e){if(this.scrollAxisLock!=="none")return;let i=Math.abs(t),s=Math.abs(e);Math.hypot(i,s)<N||(s>=i*1.35?this.scrollAxisLock="vertical":i>=s*1.35?this.scrollAxisLock="horizontal":this.scrollAxisLock="free")}nextDt(t,e,i){return t?Math.min(i,Math.max(1,Math.round(e-t))):0}allocTouchSlot(t){let e=this.touchSlots.get(t);if(e!==void 0)return e;let i=new Set(this.touchSlots.values());for(let s=0;s<ft;s++)if(!i.has(s))return this.touchSlots.set(t,s),s;return null}cancelNativeTouches(t){if(!(!this.transport.sendTouch||this.touchSlots.size===0)){for(let[e,i]of this.touchSlots){let s=this.touches.get(e),[o,n]=s?this.toNormalized(s.x,s.y):[this.cursorX,this.cursorY],r=this.nextDt(this.lastTouchAt,t,255);this.lastTouchAt=t,this.transport.sendTouch(T.CANCEL,i,o,n,r)}this.touchSlots.clear(),this.lastTouchAt=0}}emitTouchScroll(t,e,i){this.scrollAxisLock==="vertical"?t=0:this.scrollAxisLock==="horizontal"&&(e=0);let[s,o]=this.toLogicalScrollDelta(t,e),n=-s||0,r=-o||0;if(n===0&&r===0)return;let l=this.nextDt(this.lastScrollAt,i,65535);this.lastScrollAt=i,this.scrollSent=!0,this.transport.sendScroll(!1,n,r,l)}finishTouchScroll(t=performance.now()){if(this.scrollSent){let e=this.nextDt(this.lastScrollAt,t,65535);this.scrollSent=!1,this.transport.sendScroll(!1,0,0,e)}this.lastScrollAt=0,this.scrollAxisLock="none"}startMultiTouch(t){this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1,this.finishTouchScroll(),this.directButtonDown&&(this.transport.sendButton(!1,b[0]),this.directButtonDown=!1),this.trackpadDragging&&(this.transport.sendButton(!1,b[0]),this.trackpadDragging=!1),this.cancelGesture(!0);let e=this.measureTouches();if(this.multiScrollOriginX=e.x,this.multiScrollOriginY=e.y,this.multiTouchMaxFingers=Math.max(this.multiTouchMaxFingers,e.fingers),this.multiTouchDownAt===0&&(this.multiTouchDownAt=t),e.fingers>=3){let i=Math.min(e.fingers,5);this.gesture={kind:"swipe",fingers:i,startDistance:e.distance,lastDistance:e.distance,lastAngle:e.angle,lastCenterX:e.x,lastCenterY:e.y,accumSpread:0},this.transport.sendSwipe(v.BEGIN,i)}else this.gesture={kind:"scroll",fingers:2,startDistance:e.distance,lastDistance:e.distance,lastAngle:e.angle,lastCenterX:e.x,lastCenterY:e.y,accumSpread:0}}moveMultiTouch(t,e){let i=this.gesture;if(!i)return;let s=this.measureTouches(),o=s.x-i.lastCenterX,n=s.y-i.lastCenterY,r=s.distance-i.lastDistance;if(i.accumSpread+=Math.abs(r),(Math.hypot(o,n)>2||Math.abs(r)>2)&&(this.multiTouchMoved=!0),i.kind==="scroll"&&(Math.abs(s.distance-i.startDistance)>28&&i.accumSpread>Math.hypot(o,n)*1.4?(this.finishTouchScroll(t),i.kind="pinch",this.localZoomActive||this.transport.sendPinch(v.BEGIN,2)):(this.resolveAxisLock(s.x-this.multiScrollOriginX,s.y-this.multiScrollOriginY),this.emitTouchScroll(o,n,t))),i.kind==="pinch")if(this.localZoomActive){let l=i.lastDistance>1?s.distance/i.lastDistance:1;this.transport.onLocalZoom?.(l,o,n)}else{let[l,c]=this.toStreamDelta(o,n),d=s.angle-i.lastAngle;d>180&&(d-=360),d<-180&&(d+=360);let u=i.startDistance>1?s.distance/i.startDistance:1;this.transport.sendPinch(v.UPDATE,2,u,d,l,c)}else if(i.kind==="swipe"){let[l,c]=this.toStreamDelta(o,n);this.transport.sendSwipe(v.UPDATE,i.fingers,l,c)}i.lastCenterX=s.x,i.lastCenterY=s.y,i.lastDistance=s.distance,i.lastAngle=s.angle}applyTrackpadDelta(t,e,i){let s=Math.hypot(t,e);if(s===0)return;let o=s/Math.max(4,i),n=Math.min(2.6,Math.max(.9,.95+o*.65)),r=this.getRect(),l=t*n/Math.max(320,r.width||640),c=e*n/Math.max(320,r.height||640);this.cursorX=this.clamp01(this.cursorX+l),this.cursorY=this.clamp01(this.cursorY+c),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,!0)}handlePointerDown(t){let e=t.now??performance.now();if(this.scrollAxisLock="none",t.pointerType!=="touch"){let[r,l]=this.toNormalized(t.clientX,t.clientY);this.cursorX=r,this.cursorY=l,this.transport.sendMotion(r,l);let c=b[t.button];c&&this.transport.sendButton(!0,c);return}this.touches.set(t.pointerId,{id:t.pointerId,x:t.clientX,y:t.clientY,startX:t.clientX,startY:t.clientY,lastX:t.clientX,lastY:t.clientY,lastT:e});let i=!!(t.forceTrackpad||this.mode==="trackpad");if(!i&&!!this.transport.sendTouch){if(this.touches.size>=3||this.touches.size===2&&this.localZoomActive){this.cancelNativeTouches(e),this.startMultiTouch(e);return}let r=this.allocTouchSlot(t.pointerId);if(r!==null){let[l,c]=this.toNormalized(t.clientX,t.clientY);this.cursorX=l,this.cursorY=c;let d=this.touchSlots.size===1?0:this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=e,this.transport.sendTouch(T.DOWN,r,l,c,d)}return}if(this.touches.size>=2){this.startMultiTouch(e);return}if(this.singleTouchMoved=!1,this.multiTouchDownAt=0,this.multiTouchMaxFingers=1,this.multiTouchMoved=!1,i){e-this.lastTapAt<260&&(this.trackpadDragging=!0,this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]),this.transport.onHaptic?.("tap")),this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,!0);return}this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1;let[o,n]=this.toNormalized(t.clientX,t.clientY);if(this.cursorX=o,this.cursorY=n,this.transport.sendMotion(o,n),this.lastDirectTap&&e-this.lastDirectTap.at<260&&Math.hypot(t.clientX-this.lastDirectTap.x,t.clientY-this.lastDirectTap.y)<28){this.lastDirectTap=null,this.directDragging=!0,this.directButtonDown=!0,this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]);return}this.directLongPressTimer=setTimeout(()=>{this.directLongPressTimer=null,!(this.touches.size!==1||this.directScrolling||this.singleTouchMoved)&&(this.directDragging=!0,this.directButtonDown=!0,this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",this.cursorX,this.cursorY),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]))},pt)}handlePointerMove(t){let e=t.now??performance.now();if(t.pointerType!=="touch"){let[d,u]=this.toNormalized(t.clientX,t.clientY);this.cursorX=d,this.cursorY=u,this.transport.sendMotion(d,u);return}let i=this.touches.get(t.pointerId);if(!i)return;let s=t.clientX-i.lastX,o=t.clientY-i.lastY,n=Math.max(1,e-i.lastT);if(i.x=t.clientX,i.y=t.clientY,i.lastX=t.clientX,i.lastY=t.clientY,i.lastT=e,this.touches.size>=2&&this.gesture){this.moveMultiTouch(e,n);return}let r=this.touchSlots.get(t.pointerId);if(r!==void 0&&!t.forceTrackpad&&this.mode==="direct"&&this.transport.sendTouch){let[d,u]=this.toNormalized(t.clientX,t.clientY);this.cursorX=d,this.cursorY=u;let h=this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=e,this.transport.sendTouch(T.MOTION,r,d,u,h);return}let l=Math.hypot(i.x-i.startX,i.y-i.startY);if(l>=N&&!this.singleTouchMoved&&(this.singleTouchMoved=!0),t.forceTrackpad||this.mode==="trackpad"){this.applyTrackpadDelta(s,o,n);return}if(this.directDragging&&this.directButtonDown){let[d,u]=this.toNormalized(t.clientX,t.clientY);this.cursorX=d,this.cursorY=u,this.transport.onTouchFeedback?.("drag-move",d,u),this.transport.sendMotion(d,u);return}if(!this.directScrolling&&l>=N){this.clearDirectTimer(),this.directScrolling=!0,this.resolveAxisLock(i.x-i.startX,i.y-i.startY),this.emitTouchScroll(s,o,e);return}this.directScrolling&&this.emitTouchScroll(s,o,e)}handlePointerUp(t){let e=t.now??performance.now();if(t.pointerType!=="touch"){let n=b[t.button];n&&this.transport.sendButton(!1,n);return}let i=this.touches.get(t.pointerId);this.touches.delete(t.pointerId);let s=this.touchSlots.get(t.pointerId);if(s!==void 0&&!t.forceTrackpad&&this.transport.sendTouch){this.touchSlots.delete(t.pointerId);let[n,r]=this.toNormalized(t.clientX,t.clientY);this.cursorX=n,this.cursorY=r;let l=this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=this.touchSlots.size>0?e:0,this.transport.sendTouch(t.cancelled?T.CANCEL:T.UP,s,n,r,l),this.touches.size===0&&(this.multiTouchDownAt=0,this.multiTouchMaxFingers=0);return}if(this.gesture){if(this.touches.size>=2){this.startMultiTouch(e);return}let n=!t.cancelled&&this.multiTouchMaxFingers===2&&!this.multiTouchMoved&&e-this.multiTouchDownAt<260,r=this.gesture.kind==="scroll";this.cancelGesture(!!t.cancelled),n?(this.transport.onHaptic?.("tap"),this.transport.sendButton(!0,b[2]),this.transport.sendButton(!1,b[2])):r&&this.touches.size===0&&this.finishTouchScroll(e),this.touches.size===0&&(this.multiTouchDownAt=0,this.multiTouchMaxFingers=0);return}if(this.trackpadDragging){this.trackpadDragging=!1,this.transport.sendButton(!1,b[0]);return}if(t.forceTrackpad||this.mode==="trackpad"){!t.cancelled&&!this.singleTouchMoved&&this.multiTouchMaxFingers<=1&&i&&(this.lastTapAt=e,this.transport.onHaptic?.("tap"),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]),this.transport.sendButton(!1,b[0]));return}if(this.clearDirectTimer(),this.directDragging||this.directButtonDown){this.directDragging=!1,this.directButtonDown=!1,this.transport.onTouchFeedback?.("drag-end",this.cursorX,this.cursorY),this.transport.sendButton(!1,b[0]);return}if(this.directScrolling){this.directScrolling=!1,this.finishTouchScroll(e);return}if(!t.cancelled&&!this.singleTouchMoved){let[n,r]=this.toNormalized(t.clientX,t.clientY);this.cursorX=n,this.cursorY=r,this.lastDirectTap={at:e,x:t.clientX,y:t.clientY},this.transport.onHaptic?.("tap"),this.transport.onTouchFeedback?.("tap",n,r),this.transport.sendMotion(n,r),this.transport.sendButton(!0,b[0]),this.transport.sendButton(!1,b[0])}}handleWheel(t){if(t.ctrlKey&&!this.heldKeys.has(g.ControlLeft)&&!this.heldKeys.has(g.ControlRight)){this.stepWheelGesture(y.PINCH,2,o=>{o.scale*=Math.exp(-t.deltaY/100),this.transport.sendPinch(v.UPDATE,2,o.scale,0,0,0)});return}let e=t.wheelDeltaY??0,i=t.wheelDeltaX??0,s=t.deltaMode!==0||(e&&e%120===0||i&&i%120===0)&&Math.max(Math.abs(t.deltaX),Math.abs(t.deltaY))>=40;if(this.swipeWheelMode&&!s){this.stepWheelGesture(y.SWIPE,3,()=>{this.transport.sendSwipe(v.UPDATE,3,-t.deltaX,-t.deltaY)});return}if(s){let o=t.deltaMode===1?3:t.deltaMode===2?1:null,n=o?t.deltaX/o:-i/120,r=o?t.deltaY/o:-e/120;this.transport.sendScroll(!0,n,r)}else this.transport.sendScroll(!1,t.deltaX,t.deltaY)}handleSafariGesture(t,e,i){t==="start"?(this.safariAngle=0,this.transport.sendPinch(v.BEGIN,2)):t==="change"?(this.transport.sendPinch(v.UPDATE,2,e,i-this.safariAngle,0,0),this.safariAngle=i):this.transport.sendPinch(v.END,2)}handleKeyEvent(t,e,i){let s=g[t];if(!s)return!1;if(e&&i)return!0;let o=s===g.MetaLeft||s===g.MetaRight;if(e)this.heldKeys.add(s),!o&&(this.heldKeys.has(g.MetaLeft)||this.heldKeys.has(g.MetaRight))&&this.metaHeldKeys.add(s);else if(this.heldKeys.delete(s),this.metaHeldKeys.delete(s),o){for(let n of this.metaHeldKeys)this.heldKeys.delete(n)&&this.transport.sendKey(!1,n);this.metaHeldKeys.clear()}return this.transport.sendKey(e,s),!0}stepWheelGesture(t,e,i){this.wheelGesture&&this.wheelGesture.type!==t&&this.endWheelGesture(),this.wheelGesture||(this.wheelGesture={type:t,fingers:e,scale:1,timer:setTimeout(()=>this.endWheelGesture(),150)},t===y.PINCH?this.transport.sendPinch(v.BEGIN,e):this.transport.sendSwipe(v.BEGIN,e)),i(this.wheelGesture),clearTimeout(this.wheelGesture.timer),this.wheelGesture.timer=setTimeout(()=>this.endWheelGesture(),150)}endWheelGesture(){if(!this.wheelGesture)return;let t=this.wheelGesture;clearTimeout(t.timer),this.wheelGesture=null,t.type===y.PINCH?this.transport.sendPinch(v.END,t.fingers):this.transport.sendSwipe(v.END,t.fingers)}cancelTouches(){this.cancelNativeTouches(performance.now()),this.finishTouchScroll(),this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1,this.touches.clear(),this.directButtonDown&&(this.directButtonDown=!1,this.transport.onTouchFeedback?.("drag-end",this.cursorX,this.cursorY),this.transport.sendButton(!1,b[0])),this.trackpadDragging&&(this.trackpadDragging=!1,this.transport.sendButton(!1,b[0])),this.cancelGesture(!0)}releaseAll(){this.heldKeys.clear(),this.metaHeldKeys.clear(),this.cancelTouches(),this.endWheelGesture(),this.transport.sendRelease()}};var et={edge:"bottom",ratio:1,hidden:!1},it="proscenium.remote.prefs.v1";function M(a,t,e){return Math.min(e,Math.max(t,a))}function F(a,t,e,i,s,o,n=10){let r=Math.max(n,s-e-n),l=Math.max(n,o-i-n);return{left:Math.round(M(a,n,r)),top:Math.round(M(t,n,l))}}function z(a,t,e,i,s,o=10){let n=M(Number.isFinite(a.ratio)?a.ratio:1,0,1),r=Math.max(o,i-t-o),l=Math.max(o,s-e-o);switch(a.edge){case"top":return{left:Math.round(o+n*(r-o)),top:o};case"bottom":return{left:Math.round(o+n*(r-o)),top:Math.round(l)};case"left":return{left:o,top:Math.round(o+n*(l-o))};case"right":return{left:Math.round(r),top:Math.round(o+n*(l-o))}}}function st(a,t,e,i,s,o,n=10){let r=F(a,t,e,i,s,o,n),l=Math.max(n,s-e-n),c=Math.max(n,o-i-n),d=Math.abs(r.left-n),u=Math.abs(l-r.left),h=Math.abs(r.top-n),f=Math.abs(c-r.top),p=Math.min(d,u,h,f),m;p===f?m="bottom":p===h?m="top":p===u?m="right":m="left";let x=Math.max(1,l-n),k=Math.max(1,c-n),E=M(m==="top"||m==="bottom"?(r.left-n)/x:(r.top-n)/k,0,1);return{...z({edge:m,ratio:E,hidden:!1},e,i,s,o,n),edge:m,ratio:E}}function ot(a,t,e,i,s,o=8,n=10){let r=a.top-n,l=s-n-(a.top+a.height),c=a.left-n,d=i-n-(a.left+a.width),u=a.left+a.width/2,f=a.top+a.height/2>=s/2,p;f&&r>=e+o?p="above":!f&&l>=e+o?p="below":r>=e+o?p="above":l>=e+o?p="below":d>=t+o&&d>=c?p="right":c>=t+o?p="left":p=r>=l?"above":"below";let m,x;p==="above"?(m=u>=i/2?a.left+a.width-t:a.left,x=a.top-o-e):p==="below"?(m=u>=i/2?a.left+a.width-t:a.left,x=a.top+a.height+o):p==="right"?(m=a.left+a.width+o,x=a.top+a.height/2-e/2):(m=a.left-o-t,x=a.top+a.height/2-e/2);let k=Math.max(n,i-t-n),E=Math.max(n,s-e-n);return{left:Math.round(M(m,n,k)),top:Math.round(M(x,n,E)),placement:p}}function nt(a){if(a!==void 0)return a;try{if(typeof globalThis<"u"&&"localStorage"in globalThis)return globalThis.localStorage}catch{}return null}function rt(a){try{let e=(a!==void 0?a:nt())?.getItem(it);if(!e)return{};let i=JSON.parse(e);if(!i||typeof i!="object")return{};let s={};if((i.quality==="auto"||i.quality==="crisp"||i.quality==="balanced"||i.quality==="cellular")&&(s.quality=i.quality),(i.fit==="match"||i.fit==="contain"||i.fit==="zoom")&&(s.fit=i.fit),(i.touchMode==="direct"||i.touchMode==="trackpad")&&(s.touchMode=i.touchMode),typeof i.swipeWheel=="boolean"&&(s.swipeWheel=i.swipeWheel),(i.kbdMode==="direct"||i.kbdMode==="ime")&&(s.kbdMode=i.kbdMode),i.hud&&typeof i.hud=="object"){let o=i.hud;(o.edge==="left"||o.edge==="right"||o.edge==="top"||o.edge==="bottom")&&typeof o.ratio=="number"&&Number.isFinite(o.ratio)&&(s.hud={edge:o.edge,ratio:M(o.ratio,0,1),hidden:!!o.hidden})}return s}catch{return{}}}function at(a,t){try{(t!==void 0?t:nt())?.setItem(it,JSON.stringify(a))}catch{}}function lt(a){let t=Math.max(0,a.innerHeight-a.vvHeight),e=t>120,i=a.isResize&&a.wasSoftKeyboardOpen&&t<80&&a.keyboardRequested,s=Math.max(0,a.innerHeight-(a.vvHeight+a.vvOffsetTop));return{keyboardHeight:t,softKeyboardOpen:e,dismissedByUser:i,stripBottom:s}}var w="\u200B\u200B",mt={" ":"Space","-":"Minus",_:"Minus","=":"Equal","+":"Equal","[":"BracketLeft","{":"BracketLeft","]":"BracketRight","}":"BracketRight","\\":"Backslash","|":"Backslash",";":"Semicolon",":":"Semicolon","'":"Quote",'"':"Quote","`":"Backquote","~":"Backquote",",":"Comma","<":"Comma",".":"Period",">":"Period","/":"Slash","?":"Slash"};function bt(a){if(!a||a.length!==1)return null;if(/^[a-zA-Z]$/.test(a))return g[`Key${a.toUpperCase()}`]??null;if(/^[0-9]$/.test(a))return g[`Digit${a}`]??null;let t=mt[a];return t?g[t]??null:null}var dt={Backspace:"Backspace",Delete:"Delete",Enter:"Enter",Tab:"Tab",Escape:"Escape",ArrowUp:"ArrowUp",ArrowDown:"ArrowDown",ArrowLeft:"ArrowLeft",ArrowRight:"ArrowRight",Home:"Home",End:"End",PageUp:"PageUp",PageDown:"PageDown",Insert:"Insert",F1:"F1",F2:"F2",F3:"F3",F4:"F4",F5:"F5",F6:"F6",F7:"F7",F8:"F8",F9:"F9",F10:"F10",F11:"F11",F12:"F12"};function gt(a,t){let e=Array.from(a),i=Array.from(t),s=0,o=Math.min(e.length,i.length);for(;s<o&&e[s]===i[s];)s++;return{backspaces:e.length-s,insert:i.slice(s).join("")}}var P=class{composing=!1;composedText="";pendingDeleteWord=!1;sink;constructor(t){this.sink=t}initialValue(){return w}isComposing(){return this.composing}onCompositionStart(){this.composing=!0,this.composedText=""}onCompositionUpdate(t){this.composing&&this.flushCompositionDelta(t)}onCompositionEnd(t){return this.composing=!1,this.flushCompositionDelta(t),this.composedText="",w}onBeforeInput(t,e){return this.composing?{handled:!1}:t==="deleteWordBackward"?(this.pendingDeleteWord=!0,{handled:!1}):t==="insertFromPaste"&&e?(this.sink.sendText(e),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):t==="insertLineBreak"||t==="insertParagraph"?(this.sink.sendShortcut(["Enter"]),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):t==="deleteContentForward"?(this.sink.sendShortcut(["Delete"]),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):{handled:!1}}onInput(t){return this.composing?(this.flushCompositionDelta(t),null):(this.flushValue(t),w)}onKeyDown(t){if(this.composing||t.isComposing||t.key==="Process"||t.key==="Unidentified")return{handled:!1};let e=dt[t.key]??dt[t.code],i=t.ctrlKey||t.altKey||t.metaKey,s=t.ctrlKey&&t.altKey;if(e){let o=this.buildEventChord(t,e);return this.sink.sendShortcut(o),this.sink.consumeOneshot(),{handled:!0}}if(i&&!s&&g[t.code]){let o=this.buildEventChord(t,t.code);return this.sink.sendShortcut(o),this.sink.consumeOneshot(),{handled:!0}}return{handled:!1}}buildEventChord(t,e){let i=[];return t.ctrlKey&&!this.sink.isModifierActive?.("ctrl")&&i.push("ControlLeft"),t.altKey&&!this.sink.isModifierActive?.("alt")&&i.push("AltLeft"),t.metaKey&&!this.sink.isModifierActive?.("super")&&i.push("MetaLeft"),t.shiftKey&&!this.sink.isModifierActive?.("shift")&&i.push("ShiftLeft"),i.push(e),i}emitInsertedText(t){if(t){if(t.length===1){if(this.sink.hasNonShiftModifier()){let e=bt(t);if(e!==null){this.sink.sendKey(!0,e),this.sink.sendKey(!1,e),this.sink.consumeOneshot();return}}if(this.sink.isShiftModifierActive()&&/^[a-z]$/.test(t)){this.sink.sendText(t.toUpperCase()),this.sink.consumeOneshot();return}}this.sink.sendText(t),this.sink.consumeOneshot()}}flushCompositionDelta(t){let e=t.replace(/\u200B/g,""),{backspaces:i,insert:s}=gt(this.composedText,e);if(this.composedText=e,!(i===0&&!s)){for(let o=0;o<i;o++)this.sink.sendShortcut(["Backspace"]);s?this.emitInsertedText(s):i>0&&this.sink.consumeOneshot()}}flushValue(t){let e=0;for(;e<w.length&&t[e]==="\u200B";)e++;let i=t.slice(e).replace(/\u200B/g,""),s=w.length-e;if(s>0&&i.length===0){if(this.pendingDeleteWord){this.pendingDeleteWord=!1,this.sink.sendShortcut(["ControlLeft","Backspace"]),this.sink.consumeOneshot();return}let o=Math.min(2,s);for(let n=0;n<o;n++)this.sink.sendShortcut(["Backspace"]);this.sink.consumeOneshot();return}this.pendingDeleteWord=!1,i.length!==0&&this.emitInsertedText(i)}};var I=class extends EventTarget{src;token;wantedOutput;canvas;ctx=null;autoReconnect;socket=null;decoder=null;config=null;waitingForKey=!0;state="idle";destroyed=!1;reconnectTimer=null;reconnectDelay=500;pingTimer=null;statsTimer=null;resizeTimer=null;wakeSentinel=null;outputs=[];activeOutput="";cursorName="default";lastWsUrl="";desiredViewport=null;lastSentViewportKey="";pings=new Map;pingId=0;roundTrip=null;lastServerActivityAt=0;lastKeyframeAt=-1/0;decoderPreferenceIndex=0;decoderGeneration=0;chunksSinceConfig=0;framesSinceConfig=0;firstChunkAt=0;decoderMode="hw";sentAt=new Map;lastServerMs=null;lastDecodeMs=null;stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:performance.now()};totals={frames:0,dropped:0,keys:0,bytes:0,connectedAt:0};gaps={last:0,max:0,sum:0,count:0};history={fps:[],rate:[],latency:[]};onVisibility=()=>{typeof document>"u"||(document.hidden?(this.sendRelease(),this.setPaused(!0)):(this.setPaused(!1),this.socket?.readyState===WebSocket.OPEN?(this.requestKeyframe(),this.acquireWakeLock()):this.state==="disconnected"&&this.connect()))};onOnline=()=>{!this.destroyed&&this.state==="disconnected"&&(this.reconnectDelay=500,this.connect())};constructor(t={}){super(),this.src=t.src??"",this.token=t.token??"",this.wantedOutput=t.output??"",this.autoReconnect=t.autoReconnect??!0,this.canvas=t.canvas??null,this.canvas&&(this.ctx=this.canvas.getContext("2d",{alpha:!1})),typeof document<"u"&&document.addEventListener("visibilitychange",this.onVisibility),typeof window<"u"&&window.addEventListener("online",this.onOnline)}addEventListener(t,e,i){super.addEventListener(t,e,i)}emit(t,e){this.dispatchEvent(new CustomEvent(t,{detail:e}))}setState(t,e){this.state=t,this.emit("state",{state:t,reason:e}),t!=="live"&&this.emitStats(null)}getState(){return this.state}getConfig(){return this.config}getOutputs(){return{activeOutput:this.activeOutput,outputs:this.outputs}}attachCanvas(t){this.canvas=t,this.ctx=t.getContext("2d",{alpha:!1}),this.config&&(this.canvas.width=this.config.width,this.canvas.height=this.config.height)}configureSource(t){let e=t.src!==void 0?t.src:this.src,i=t.token!==void 0?t.token:this.token,s=t.output!==void 0?t.output:this.wantedOutput,o=e!==this.src||i!==this.token;this.src=e,this.token=i,s!==this.wantedOutput&&(this.wantedOutput=s,!o&&s&&this.socket?.readyState===WebSocket.OPEN&&this.selectOutput(s)),o&&this.socket&&(this.reconnectDelay=500,this.connect())}async fetchInfo(){let{infoUrl:t}=O(this.src,this.token),e={};this.token.trim()&&(e.Authorization=`Bearer ${this.token.trim()}`);let i=await fetch(t,{headers:e,cache:"no-store"});if(!i.ok)throw new Error(`HTTP ${i.status}`);return await i.json()}connect(){if(this.destroyed)return;if(typeof VideoDecoder>"u"){let s=typeof window<"u"&&!window.isSecureContext?"insecure-context":"no-webcodecs";this.setState("unsupported",s);return}this.closeSocketOnly(),this.reconnectTimer!==null&&(clearTimeout(this.reconnectTimer),this.reconnectTimer=null);let t=O(this.src,this.token);this.lastWsUrl=t.wsUrl,this.setState("connecting");let e=!1,i=new WebSocket(t.wsUrl,t.wsProtocols);i.binaryType="arraybuffer",this.socket=i,i.onopen=()=>{this.socket===i&&(e=!0,this.reconnectDelay=500,this.lastServerActivityAt=performance.now(),this.lastKeyframeAt=-1/0,this.decoderPreferenceIndex=0,this.lastSentViewportKey="",this.totals={frames:0,dropped:0,keys:0,bytes:0,connectedAt:performance.now()},this.stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:performance.now()},this.startTimers(),this.setState("live"),this.acquireWakeLock(),this.wantedOutput&&this.sendControl({type:"output",name:this.wantedOutput}),this.desiredViewport&&this.flushViewportControl(),typeof document<"u"&&document.hidden&&this.setPaused(!0))},i.onmessage=s=>{this.socket===i&&(this.lastServerActivityAt=performance.now(),typeof s.data=="string"?this.onTextMessage(s.data):s.data instanceof ArrayBuffer&&this.onBinaryMessage(s.data))},i.onclose=()=>{this.socket===i&&(this.socket=null,this.stopTimers(),this.roundTrip=null,this.pings.clear(),this.config=null,this.decoder&&this.decoder.state!=="closed"&&this.decoder.close(),this.decoder=null,this.releaseWakeLock(),!this.destroyed&&(e?(this.setState("disconnected"),this.scheduleReconnect()):this.diagnoseFailure()))}}disconnect(){this.reconnectTimer!==null&&(clearTimeout(this.reconnectTimer),this.reconnectTimer=null),this.closeSocketOnly(),this.releaseWakeLock(),this.setState("idle")}destroy(){this.destroyed=!0,this.disconnect(),this.resizeTimer!==null&&clearTimeout(this.resizeTimer),typeof document<"u"&&document.removeEventListener("visibilitychange",this.onVisibility),typeof window<"u"&&window.removeEventListener("online",this.onOnline)}async diagnoseFailure(){try{let t=await this.fetchInfo();if(t.authRequired&&!t.authenticated){this.setState("auth_required");return}}catch{}this.destroyed||(this.setState("disconnected"),this.scheduleReconnect())}scheduleReconnect(){if(!this.autoReconnect||this.destroyed||this.reconnectTimer!==null)return;let t=this.reconnectDelay;this.reconnectDelay=Math.min(5e3,Math.round(this.reconnectDelay*1.6)),this.reconnectTimer=setTimeout(()=>{this.reconnectTimer=null,this.connect()},t)}closeSocketOnly(){if(this.stopTimers(),this.socket){let t=this.socket;this.socket=null,t.onopen=null,t.onmessage=null,t.onclose=null,(t.readyState===WebSocket.OPEN||t.readyState===WebSocket.CONNECTING)&&t.close()}}startTimers(){this.stopTimers(),this.pingTimer=setInterval(()=>{if(!this.socket||this.socket.readyState!==WebSocket.OPEN)return;let t=performance.now();if(this.lastServerActivityAt>0&&t-this.lastServerActivityAt>5e3){this.socket.close();return}if(this.config&&this.chunksSinceConfig>=1&&this.framesSinceConfig===0&&this.firstChunkAt>0&&t-this.firstChunkAt>1500&&(console.warn("proscenium-remote decoder stall detected; falling back to software/compat config"),this.decoderPreferenceIndex++,this.configureDecoder(this.config),this.requestKeyframe(!0)),this.pingId=this.pingId+1>>>0,this.pings.set(this.pingId,t),this.pings.size>10){let e=this.pings.keys().next().value;e!==void 0&&this.pings.delete(e)}this.sendBinary(Q(this.pingId))},1e3),this.statsTimer=setInterval(()=>{if(!this.socket||this.socket.readyState!==WebSocket.OPEN||!this.config)return;let t=performance.now(),e=Math.max(.001,(t-this.stats.since)/1e3),i=Math.round(this.stats.frames/e),s=this.stats.bytes*8/e/1e6;this.stats.served&&(this.lastServerMs=this.stats.serverMs/this.stats.served),this.stats.decoded&&(this.lastDecodeMs=this.stats.decodeMs/this.stats.decoded);let o=this.roundTrip===null?null:this.roundTrip/2,n=[this.lastServerMs,o,this.lastDecodeMs].filter(d=>d!==null),r=n.length?n.reduce((d,u)=>d+u,0):null;r!==null&&this.history.latency.push(r),this.history.fps.push(i),this.history.rate.push(s);for(let d of Object.values(this.history))for(;d.length>60;)d.shift();let l=this.gaps.count?this.gaps.sum/this.gaps.count:null,c=this.gaps.max;this.gaps.max=0,this.gaps.sum=0,this.gaps.count=0,this.emitStats({state:this.state,wsUrl:this.lastWsUrl,config:this.config,fps:i,mbps:s,serverMs:this.lastServerMs,decodeMs:this.lastDecodeMs,roundTripMs:this.roundTrip,latencyMs:r,gapAvgMs:l,gapMaxMs:c,queueSize:this.decoder?.state==="configured"?this.decoder.decodeQueueSize:0,decoderMode:this.decoderMode,cursor:this.cursorName,totals:{frames:this.totals.frames,dropped:this.totals.dropped,keys:this.totals.keys,bytes:this.totals.bytes,uptimeSeconds:this.totals.connectedAt?(t-this.totals.connectedAt)/1e3:0},history:{fps:[...this.history.fps],rate:[...this.history.rate],latency:[...this.history.latency]}}),this.stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:t}},1e3)}stopTimers(){this.pingTimer!==null&&(clearInterval(this.pingTimer),this.pingTimer=null),this.statsTimer!==null&&(clearInterval(this.statsTimer),this.statsTimer=null)}emitStats(t){if(t){this.emit("stats",t);return}this.emit("stats",{state:this.state,wsUrl:this.lastWsUrl,config:this.config,fps:0,mbps:0,serverMs:this.lastServerMs,decodeMs:this.lastDecodeMs,roundTripMs:this.roundTrip,latencyMs:null,gapAvgMs:null,gapMaxMs:0,queueSize:0,decoderMode:this.decoderMode,cursor:this.cursorName,totals:{frames:this.totals.frames,dropped:this.totals.dropped,keys:this.totals.keys,bytes:this.totals.bytes,uptimeSeconds:0},history:{fps:[...this.history.fps],rate:[...this.history.rate],latency:[...this.history.latency]}})}async acquireWakeLock(){if(!(this.wakeSentinel||typeof navigator>"u"))try{let t=navigator.wakeLock;t&&(this.wakeSentinel=await t.request("screen"))}catch{}}async releaseWakeLock(){let t=this.wakeSentinel;if(this.wakeSentinel=null,t)try{await t.release()}catch{}}onFrameDecoded=t=>{this.framesSinceConfig++;let e=this.sentAt.get(t.timestamp);e!==void 0&&(this.stats.decodeMs+=performance.now()-e,this.stats.decoded++,this.sentAt.delete(t.timestamp)),this.ctx&&this.ctx.drawImage(t,0,0),t.close(),this.stats.frames++,this.totals.frames++;let i=performance.now();if(this.gaps.last){let s=i-this.gaps.last;s<1e3&&(this.gaps.max=Math.max(this.gaps.max,s),this.gaps.sum+=s,this.gaps.count++)}this.gaps.last=i};configureDecoder(t){this.config=t,this.chunksSinceConfig=0,this.framesSinceConfig=0,this.firstChunkAt=0;let e=++this.decoderGeneration;if(this.decoder&&this.decoder.state!=="closed")try{this.decoder.close()}catch{}let s=typeof navigator<"u"&&/Android/i.test(navigator.userAgent)?[{codec:t.codec,codedWidth:t.width,codedHeight:t.height},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,hardwareAcceleration:"prefer-software"},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,optimizeForLatency:!0}]:[{codec:t.codec,codedWidth:t.width,codedHeight:t.height,optimizeForLatency:!0},{codec:t.codec,codedWidth:t.width,codedHeight:t.height},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,hardwareAcceleration:"prefer-software"}],o=s[this.decoderPreferenceIndex%s.length];this.decoderMode=o.hardwareAcceleration==="prefer-software"?"sw":"hw";let n=new VideoDecoder({output:this.onFrameDecoded,error:r=>{console.warn("proscenium-remote decoder:",r),!(e!==this.decoderGeneration||this.destroyed)&&(this.decoderPreferenceIndex=(this.decoderPreferenceIndex+1)%s.length,setTimeout(()=>{e===this.decoderGeneration&&!this.destroyed&&this.config&&(this.configureDecoder(this.config),this.requestKeyframe(!0))},400))}});try{n.configure(o)}catch(r){console.warn("proscenium-remote decoder.configure:",r),this.decoderPreferenceIndex=(this.decoderPreferenceIndex+1)%s.length;let l=s[this.decoderPreferenceIndex];this.decoderMode=l.hardwareAcceleration==="prefer-software"?"sw":"hw",n.configure(l)}this.decoder=n,this.canvas&&(this.canvas.width!==t.width||this.canvas.height!==t.height)&&(this.canvas.width=t.width,this.canvas.height=t.height),this.waitingForKey=!0,this.emit("config",t)}onBinaryMessage(t){let e=j(t);if(e&&(this.stats.bytes+=t.byteLength,this.totals.bytes+=t.byteLength,e.serverMs>0&&(this.stats.serverMs+=e.serverMs,this.stats.served++),e.key&&this.totals.keys++,!(!this.decoder||this.decoder.state!=="configured"))){if(this.waitingForKey&&!e.key){this.totals.dropped++;return}if(!e.key&&this.decoder.decodeQueueSize>6){this.totals.dropped++,this.requestKeyframe(!1);return}if(this.waitingForKey=!1,this.chunksSinceConfig===0&&(this.firstChunkAt=performance.now()),this.chunksSinceConfig++,this.sentAt.set(e.timestampUs,performance.now()),this.sentAt.size>120){let i=this.sentAt.keys().next().value;i!==void 0&&this.sentAt.delete(i)}try{this.decoder.decode(new EncodedVideoChunk({type:e.key?"key":"delta",timestamp:e.timestampUs,data:e.payload}))}catch(i){console.warn("proscenium-remote decode:",i),this.requestKeyframe(!1)}}}onTextMessage(t){let e;try{e=JSON.parse(t)}catch{return}if(e.type==="config")this.configureDecoder(e);else if(e.type==="outputs")this.outputs=e.outputs,this.activeOutput=e.activeOutput,this.emit("outputs",{activeOutput:e.activeOutput,outputs:e.outputs});else if(e.type==="cursor")this.cursorName=e.name,this.emit("cursor",{name:e.name});else if(e.type==="clipboard")this.emit("clipboard",{text:e.text});else if(e.type==="pong"&&this.pings.has(e.id)){let i=performance.now()-this.pings.get(e.id);this.pings.delete(e.id),this.roundTrip=this.roundTrip===null?i:this.roundTrip*.7+i*.3}}sendBinary(t){this.socket?.readyState===WebSocket.OPEN&&this.socket.send(t)}sendControl(t){this.socket?.readyState===WebSocket.OPEN&&this.socket.send(JSON.stringify(t))}sendMotion=(t,e)=>this.sendBinary(V(t,e));sendButton=(t,e)=>this.sendBinary(q(t,e));sendScroll=(t,e,i,s=0)=>this.sendBinary(Y(t,e,i,s));sendTouch=(t,e,i,s,o=0)=>this.sendBinary($(t,e,i,s,o));sendKey=(t,e)=>this.sendBinary(X(t,e));sendSwipe=(t,e,i=0,s=0)=>this.sendBinary(R(7,t,e,[i,s]));sendPinch=(t,e,i=1,s=0,o=0,n=0)=>this.sendBinary(R(8,t,e,[i,s,o,n]));sendRelease=()=>this.sendBinary(G());requestKeyframe(t=!1){let e=performance.now();this.waitingForKey=!0,!(!t&&e-this.lastKeyframeAt<1500)&&(this.lastKeyframeAt=e,this.sendBinary(_()))}sendText(t){t&&this.sendControl({type:"text",text:t})}sendShortcut(t){let e=t.map(i=>g[i]).filter(i=>typeof i=="number");for(let i of e)this.sendKey(!0,i);for(let i=e.length-1;i>=0;i--)this.sendKey(!1,e[i])}selectOutput(t){this.wantedOutput=t,this.sendControl({type:"output",name:t})}sendClipboard(t){this.sendControl({type:"clipboard",text:t})}setPaused(t){this.sendControl({type:"pause",paused:t})}setViewport(t){let e=typeof navigator<"u"?navigator.connection:void 0,i=e?{effectiveType:e.effectiveType,saveData:e.saveData,downlinkMbps:e.downlink}:void 0;this.desiredViewport=tt({...t,net:i}),this.resizeTimer!==null&&(clearTimeout(this.resizeTimer),this.resizeTimer=null),t.immediate?this.flushViewportControl():this.resizeTimer=setTimeout(()=>{this.resizeTimer=null,this.flushViewportControl()},120)}flushViewportControl(){let t=this.desiredViewport;if(!t||this.socket?.readyState!==WebSocket.OPEN)return;let e=`${t.width??""}x${t.height??""}@${t.scale??""}|${t.maxWidth}x${t.maxHeight}@${t.fps}:${t.bitrate}`;e!==this.lastSentViewportKey&&(this.lastSentViewportKey=e,t.width&&t.height?this.sendControl({type:"viewport",...t}):this.sendControl({type:"quality",maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:t.bitrate}))}};var vt=`
:host {
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 240px;
  min-height: 240px;
  overflow: hidden;
  background: #0c0e13;
  color: #edf0f7;
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: none;
}
*, *::before, *::after {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}
.root {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #0c0e13;
}
.viewport {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  touch-action: none;
}
.stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: center center;
}
canvas {
  display: block;
  background: #000;
  outline: none;
  touch-action: none;
  -webkit-tap-highlight-color: transparent;
}
canvas:focus, canvas:focus-visible { outline: none; }
.cursor {
  position: absolute;
  left: 0;
  top: 0;
  width: 22px;
  height: 22px;
  margin-left: -4px;
  margin-top: -3px;
  pointer-events: none;
  display: none;
  z-index: 4;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.75));
  transition: opacity 0.15s ease;
}
.cursor.shown { display: block; }
.cursor.clicked { transform: scale(0.86); }
.touch-ring {
  position: absolute;
  left: 0;
  top: 0;
  width: 34px;
  height: 34px;
  margin-left: -17px;
  margin-top: -17px;
  border-radius: 50%;
  pointer-events: none;
  opacity: 0;
  transform: scale(0.45);
  border: 2px solid rgba(122, 162, 255, 0.9);
  background: rgba(122, 162, 255, 0.14);
  z-index: 5;
}
.touch-ring.tap {
  animation: touch-tap 240ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.touch-ring.drag {
  opacity: 1;
  transform: scale(1.12);
  border-color: #7aa2ff;
  background: rgba(122, 162, 255, 0.22);
  box-shadow: 0 0 0 6px rgba(122, 162, 255, 0.14);
  transition: transform 0.14s ease, opacity 0.14s ease;
}
@keyframes touch-tap {
  0% { opacity: 0.9; transform: scale(0.45); }
  100% { opacity: 0; transform: scale(1.25); }
}

/* Draggable, edge-snapping, hideable floating glass pill HUD */
.bar {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate3d(var(--hud-x, 0px), var(--hud-y, 0px), 0);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 8px;
  max-width: calc(100% - 20px);
  border-radius: 999px;
  background: rgba(18, 21, 29, 0.84);
  border: 1px solid rgba(255, 255, 255, 0.11);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
  z-index: 12;
  touch-action: none;
  cursor: grab;
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
}
.root.mobile .bar {
  gap: 4px;
  padding: 4px 6px 4px 8px;
}
.bar.dragging {
  transition: none;
  cursor: grabbing;
}
.bar.collapsed .status,
.bar.collapsed [data-hide-collapsed] {
  display: none;
}
.root.mobile .bar.collapsed [data-act="kbd"] {
  display: inline-grid;
}
.bar.collapsed {
  padding: 4px 5px 4px 7px;
  gap: 3px;
}
.bar.hidden {
  opacity: 0;
  pointer-events: none;
  transform: translate3d(var(--hud-x, 0px), var(--hud-y, 0px), 0) scale(0.92);
}
.bar-grip {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 22px;
  color: rgba(237, 240, 247, 0.38);
  flex: none;
  cursor: grab;
  transition: color 0.14s ease;
}
.bar:hover .bar-grip {
  color: rgba(237, 240, 247, 0.72);
}
.bar.dragging .bar-grip {
  cursor: grabbing;
  color: #7aa2ff;
}
.status-hit {
  appearance: none;
  border: 0;
  margin: 0;
  padding: 3px 6px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  min-width: 0;
  transition: background 0.14s ease;
}
.status-hit:hover {
  background: rgba(255, 255, 255, 0.08);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8d94a5;
  flex: none;
}
.dot.live { background: #4cd995; box-shadow: 0 0 9px rgba(76, 217, 149, 0.8); }
.dot.down, .dot.auth_required, .dot.unsupported, .dot.disconnected { background: #ff6e6e; }
.dot.connecting { background: #7aa2ff; }
.status {
  color: #aeb5c5;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  font-variant-numeric: tabular-nums;
}
.root.compact .status { max-width: 112px; font-size: 11px; }

/* Whisper-thin edge handle when HUD pill is hidden */
.hud-tab {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 12;
  display: none;
  align-items: center;
  justify-content: center;
  touch-action: none;
  cursor: pointer;
  transform: translate3d(var(--tab-x, 0px), var(--tab-y, 0px), 0);
}
.hud-tab.shown {
  display: flex;
}
.hud-tab[data-edge="left"],
.hud-tab[data-edge="right"] {
  width: 22px;
  height: 56px;
}
.hud-tab[data-edge="top"],
.hud-tab[data-edge="bottom"] {
  width: 56px;
  height: 22px;
}
.hud-tab-pill {
  border-radius: 999px;
  background: rgba(237, 240, 247, 0.48);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
  opacity: 0.36;
  transition: opacity 0.16s ease, transform 0.16s ease, background 0.16s ease;
}
.hud-tab[data-edge="left"] .hud-tab-pill,
.hud-tab[data-edge="right"] .hud-tab-pill {
  width: 4px;
  height: 34px;
}
.hud-tab[data-edge="top"] .hud-tab-pill,
.hud-tab[data-edge="bottom"] .hud-tab-pill {
  width: 34px;
  height: 4px;
}
.hud-tab:hover .hud-tab-pill,
.hud-tab:active .hud-tab-pill,
.hud-tab.dragging .hud-tab-pill {
  opacity: 0.95;
  background: #7aa2ff;
  transform: scale(1.08);
}

button.icon-btn {
  appearance: none;
  border: 0;
  margin: 0;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: inline-grid;
  place-items: center;
  background: transparent;
  color: #edf0f7;
  cursor: pointer;
  flex: none;
  transition: background 0.14s ease, color 0.14s ease;
}
.root.mobile button.icon-btn { width: 34px; height: 34px; }
button.icon-btn:hover { background: rgba(255, 255, 255, 0.1); }
button.icon-btn[aria-pressed="true"] { background: #7aa2ff; color: #090b10; }
button.icon-btn svg { width: 15px; height: 15px; }

/* Settings drawer popover (dynamically anchored inward from HUD pill) */
.menu {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate3d(var(--menu-x, 0px), var(--menu-y, 0px), 0);
  width: min(306px, calc(100% - 20px));
  max-height: calc(100% - 20px);
  overflow-y: auto;
  padding: 12px;
  border-radius: 14px;
  background: rgba(18, 21, 29, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.55);
  z-index: 15;
  display: none;
  flex-direction: column;
  gap: 10px;
}
.menu.open { display: flex; }
.menu-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.menu-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: #dfe4f0;
  font-variant-numeric: tabular-nums;
}
.menu-status {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.menu-head-btns {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.menu-mini-btn {
  appearance: none;
  border: 0;
  border-radius: 7px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.07);
  color: #cbd1df;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.menu-mini-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
.menu-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.menu-sec + .menu-sec {
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.menu-row { display: flex; flex-direction: column; gap: 5px; }
.menu-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #8f96a8;
}
.seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.06);
}
.seg button, .pill-btn {
  appearance: none;
  border: 0;
  padding: 6px 8px;
  border-radius: 7px;
  background: transparent;
  color: #cbd1df;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.seg button[aria-selected="true"],
.pill-btn[aria-pressed="true"] {
  background: rgba(122, 162, 255, 0.24);
  color: #ffffff;
  box-shadow: inset 0 0 0 1px rgba(122, 162, 255, 0.45);
}
.menu-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pill-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #edf0f7;
  text-align: center;
}
.pill-btn:hover { background: rgba(255, 255, 255, 0.14); }
.pill-btn[data-act="install"] {
  grid-column: 1 / -1;
  background: rgba(122, 162, 255, 0.22);
  color: #dbe6ff;
  box-shadow: inset 0 0 0 1px rgba(122, 162, 255, 0.42);
}
select.field {
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
  color: #edf0f7;
  font: inherit;
}
.menu-hint {
  font-size: 11px;
  color: #7a8296;
  text-align: center;
  padding-top: 2px;
}
.root.mobile .menu-hint { display: none; }

/* Foldable Tabletop Deck (lower half when Galaxy Fold 8 is bent in flex mode) */
.fold-deck {
  display: none;
  flex: 0 0 auto;
  background: #0d1018;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  padding: 8px max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  flex-direction: column;
  gap: 8px;
  z-index: 10;
}
.root.fold-tabletop .fold-deck { display: flex; }
.fold-pad {
  flex: 1 1 auto;
  min-height: 110px;
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02));
  border: 1px solid rgba(255, 255, 255, 0.09);
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.28);
  font-size: 12px;
  touch-action: none;
}
.fold-buttons {
  display: grid;
  grid-template-columns: 1fr 0.6fr 1fr;
  gap: 8px;
}
.fold-buttons button {
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  color: #dfe4f0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.fold-buttons button:active { background: rgba(122, 162, 255, 0.25); }

/* Mobile Keyboard & Modifier Accessory Strip */
.kbd-strip {
  display: none;
  flex-direction: column;
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  padding: 6px max(8px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
  background: rgba(16, 19, 27, 0.96);
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  gap: 6px;
}
.kbd-strip.open { display: flex; }
.kbd-compose {
  display: none;
  align-items: center;
  gap: 6px;
}
.kbd-compose.open { display: flex; }
.kbd-compose-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 36px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #f4f6fb;
  font: inherit;
  font-size: 14px;
  outline: none;
}
.kbd-compose-input:focus {
  border-color: rgba(122, 162, 255, 0.7);
  background: rgba(255, 255, 255, 0.09);
}
.kbd-compose-send {
  flex: none;
  height: 36px !important;
  padding: 0 12px !important;
  border-radius: 9px !important;
  background: #7aa2ff !important;
  border-color: #7aa2ff !important;
  color: #090b10 !important;
  font-weight: 700 !important;
}
.kbd-strip-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.kbd-strip-keys {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.kbd-strip-keys::-webkit-scrollbar { display: none; }
.kbd-sep {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.12);
  flex: none;
  margin: 0 1px;
}
.kbd-strip button {
  appearance: none;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.07);
  color: #eef1f8;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.kbd-strip button:active {
  background: rgba(255, 255, 255, 0.18);
}
.kbd-strip button[aria-pressed="true"] {
  background: rgba(122, 162, 255, 0.24);
  border-color: rgba(122, 162, 255, 0.5);
  color: #fff;
}
.kbd-strip button[data-latch="oneshot"] {
  background: rgba(122, 162, 255, 0.28);
  border-color: #7aa2ff;
  color: #fff;
}
.kbd-strip button[data-latch="locked"] {
  background: #7aa2ff;
  border-color: #7aa2ff;
  color: #090b10;
  font-weight: 700;
}
.root.mobile .kbd-strip button {
  min-height: 36px;
  padding: 0 11px;
}
.kbd-done {
  background: rgba(122, 162, 255, 0.18) !important;
  border-color: rgba(122, 162, 255, 0.4) !important;
  color: #dbe6ff !important;
  font-weight: 600 !important;
}
.kbd-ime {
  position: fixed;
  left: 0;
  top: 0;
  width: 2px;
  height: 2px;
  opacity: 0.001;
  border: 0;
  padding: 0;
  margin: 0;
  pointer-events: none;
  font-size: 16px;
  resize: none;
  z-index: -1;
}

/* Stats for nerds */
.stats {
  position: absolute;
  top: max(10px, env(safe-area-inset-top));
  left: max(10px, env(safe-area-inset-left));
  z-index: 14;
  padding: 8px 28px 8px 10px;
  max-width: calc(100% - 20px);
  background: rgba(14, 15, 20, 0.84);
  border: 1px solid rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(12px);
  color: #f1f1f1;
  font: 11px/1.55 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  border-radius: 8px;
  font-variant-numeric: tabular-nums;
  display: none;
}
.stats.open { display: block; }
.stats .row { display: grid; grid-template-columns: 142px auto; column-gap: 8px; white-space: nowrap; }
.root.compact .stats .row { grid-template-columns: 108px auto; }
.stats .row > b { font-weight: 700; text-align: right; color: #fff; }
.stats .row > span { display: flex; align-items: center; gap: 6px; overflow: hidden; text-overflow: ellipsis; }
.stats .dim { color: #9ea6b8; }
.stats .graph { width: 108px; height: 12px; flex: none; }
.stats .value { min-width: 8ch; }
.stats .close {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #ccc;
  cursor: pointer;
}
.stats .close:hover { background: rgba(255, 255, 255, 0.14); }

/* Auth / notice overlay */
.overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: none;
  place-items: center;
  padding: 20px;
  background: rgba(9, 11, 16, 0.88);
  backdrop-filter: blur(18px);
}
.overlay.open { display: grid; }
.card {
  width: min(400px, 100%);
  padding: 20px;
  border-radius: 16px;
  background: rgba(22, 26, 36, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.55);
}
.card h2 { margin: 0 0 6px; font-size: 16px; font-weight: 600; color: #fff; }
.card p { margin: 0 0 14px; color: #a7aec0; font-size: 13px; }
.card a { color: #7aa2ff; }
.card form { display: flex; gap: 8px; }
.card input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font: inherit;
}
.card button.primary {
  border: 0;
  padding: 9px 16px;
  border-radius: 10px;
  background: #7aa2ff;
  color: #090b10;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
`,yt={66:"Baseline",77:"Main",88:"Extended",100:"High"};function wt(a){let t=/^avc1\.([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(a??"");if(!t)return a||"\u2013";let e=parseInt(t[1],16),i=parseInt(t[2],16),s=parseInt(t[3],16),o=yt[e]||`profile ${e}`;return e===66&&i&64&&(o="Constrained Baseline"),`${a} <span class="dim">(H.264 ${o}, L${(s/10).toFixed(1)})</span>`}function xt(a){let t=Math.floor(a%60),e=Math.floor(a/60)%60,i=Math.floor(a/3600);return i?`${i}h${String(e).padStart(2,"0")}m`:e?`${e}m${String(t).padStart(2,"0")}s`:`${t}s`}function Et(a){return a>1e9?`${(a/1e9).toFixed(2)} GB`:a>1e6?`${(a/1e6).toFixed(1)} MB`:`${Math.round(a/1e3)} KB`}function U(a,t,e,i){let s=Math.max(i,...t),o=108/60;a.innerHTML=t.map((n,r)=>{let l=Math.max(.5,n/s*12);return`<rect x="${(108-(t.length-r)*o).toFixed(1)}" y="${(12-l).toFixed(1)}" width="${(o-.35).toFixed(1)}" height="${l.toFixed(1)}" fill="${e}"/>`}).join("")}var kt=typeof globalThis<"u"&&"HTMLElement"in globalThis?globalThis.HTMLElement:class{},H=class extends kt{static observedAttributes=["src","token","output","quality","touch-mode","fit","toolbar","autoconnect"];client;input;mods;imeBridge;rootEl;viewportEl;stageEl;canvasEl;cursorEl;touchRingEl;touchRingTimer=null;barEl;dotEl;statusEl;hudTabEl;menuEl;menuDotEl;menuStatusEl;foldDeckEl;foldPadEl;kbdStripEl;composeEl;composeInputEl;imeEl;statsEl;overlayEl;outputSelectEl;quality="auto";fit="match";kbdMode="direct";composeOpen=!1;barCollapsed=!1;toolbarMode="auto";hudAnchor={...et};hudRect={left:10,top:10};isDraggingHud=!1;suppressBarClickUntil=0;suppressTabClickUntil=0;suppressStripClick=!1;lastSyncedClip="";streamSize={width:0,height:0};logicalSize={width:0,height:0};zoomState={scale:1,panX:0,panY:0};postureState={posture:"desktop",segments:[],compact:!1};softKeyboardOpen=!1;wasSoftKeyboardOpen=!1;keyboardRequested=!1;hideTimer=null;resizeObserver=null;dragCleanup=null;kbdRepeatCleanup=null;gestureCleanup=null;installPrompt=null;prefsLoaded=!1;rendered=!1;swipeWheel=!1;get remote(){return this.client}connectedCallback(){this.rendered||(this.renderShadow(),this.rendered=!0),this.syncAttributes(),this.attachObservers(),this.getAttribute("autoconnect")!=="false"&&this.client.connect()}disconnectedCallback(){this.resizeObserver?.disconnect(),this.resizeObserver=null,this.dragCleanup?.(),this.dragCleanup=null,this.kbdRepeatCleanup?.(),this.kbdRepeatCleanup=null,this.gestureCleanup?.(),this.gestureCleanup=null,typeof document<"u"&&document.removeEventListener("visibilitychange",this.onVisibilityChange),typeof window<"u"&&(window.visualViewport?.removeEventListener("resize",this.onVisualViewportResize),window.visualViewport?.removeEventListener("scroll",this.onVisualViewportScroll),window.removeEventListener("keydown",this.onWindowKeyDown,{capture:!0}),window.removeEventListener("keyup",this.onWindowKeyUp),window.removeEventListener("blur",this.onWindowBlur),window.removeEventListener("focus",this.onWindowFocus),window.removeEventListener("beforeinstallprompt",this.onBeforeInstallPrompt),window.removeEventListener("appinstalled",this.onAppInstalled)),this.client?.destroy()}attributeChangedCallback(t,e,i){if(this.rendered)if(t==="src"||t==="token"||t==="output")this.client.configureSource({src:this.getAttribute("src")??"",token:this.getAttribute("token")??"",output:this.getAttribute("output")??""});else if(t==="quality")this.quality=i||"auto",this.syncViewport(!0),this.updateControlsUI();else if(t==="touch-mode"){let s=i==="direct"?"direct":"trackpad";this.input.setMode(s),this.updateControlsUI()}else t==="fit"?(this.fit=i||"match",this.input.setLocalZoomActive(this.fit==="zoom"),this.fit!=="zoom"&&(this.zoomState={scale:1,panX:0,panY:0}),this.layoutStream(),this.syncViewport(!0),this.updateControlsUI()):t==="toolbar"&&(this.toolbarMode=i||"auto",this.applyHudVisibility())}renderShadow(){let t=this.attachShadow({mode:"open"});t.innerHTML=`
      <style>${vt}</style>
      <div class="root">
        <div class="viewport">
          <div class="stage">
            <canvas tabindex="0"></canvas>
            <div class="cursor">
              <svg viewBox="0 0 24 24" width="22" height="22">
                <path d="M4 2l14 10-6.2 1.2L15 20l-2.8 1.2L9 14.3 4 18V2z"
                      fill="#fff" stroke="#0b0c10" stroke-width="1.8" stroke-linejoin="round"/>
              </svg>
            </div>
            <div class="touch-ring"></div>
          </div>
          <div class="bar">
            <span class="bar-grip" title="Drag pill to any edge">
              <svg viewBox="0 0 10 16" width="10" height="14" fill="currentColor">
                <circle cx="3" cy="3.5" r="1.1"/><circle cx="7" cy="3.5" r="1.1"/>
                <circle cx="3" cy="8" r="1.1"/><circle cx="7" cy="8" r="1.1"/>
                <circle cx="3" cy="12.5" r="1.1"/><circle cx="7" cy="12.5" r="1.1"/>
              </svg>
            </span>
            <button class="status-hit" data-act="collapse" title="Expand / Collapse status">
              <span class="dot"></span>
              <span class="status">Connecting\u2026</span>
            </button>
            <button class="icon-btn" data-act="kbd" data-hide-collapsed title="Toggle Keyboard / IME">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <rect x="1.5" y="3.5" width="13" height="9" rx="1.6"/>
                <path d="M4 6.5h1M7.5 6.5h1M11 6.5h1M4 9.5h8"/>
              </svg>
            </button>
            <button class="icon-btn" data-act="menu" title="Stream & Input Settings">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>
                <circle cx="6" cy="4.5" r="1.4" fill="#12151d"/>
                <circle cx="10.5" cy="8" r="1.4" fill="#12151d"/>
                <circle cx="5.5" cy="11.5" r="1.4" fill="#12151d"/>
              </svg>
            </button>
            <button class="icon-btn" data-act="hide" title="Hide HUD (Ctrl+Alt+Shift+H)">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <path d="M3 8h10M10.5 5.5L13 8l-2.5 2.5"/>
              </svg>
            </button>
          </div>
          <div class="hud-tab" data-edge="bottom" title="Show HUD">
            <span class="hud-tab-pill"></span>
          </div>
          <div class="menu">
            <div class="menu-head">
              <div class="menu-title">
                <span class="dot menu-dot"></span>
                <span class="menu-status">Connecting\u2026</span>
              </div>
              <div class="menu-head-btns">
                <button class="menu-mini-btn" data-act="hide" title="Hide HUD (Ctrl+Alt+Shift+H)">Hide</button>
                <button class="menu-mini-btn" data-act="close-menu" title="Close">\u2715</button>
              </div>
            </div>
            <div class="menu-sec">
              <div class="menu-row">
                <div class="menu-label">Viewport</div>
                <div class="seg" data-group="fit">
                  <button data-val="match" aria-selected="true">Match</button>
                  <button data-val="contain" aria-selected="false">Fit</button>
                  <button data-val="zoom" aria-selected="false">Zoom</button>
                </div>
              </div>
              <div class="menu-row">
                <div class="menu-label">Quality</div>
                <div class="seg" data-group="quality">
                  <button data-val="auto" aria-selected="true">Auto</button>
                  <button data-val="crisp" aria-selected="false">Crisp</button>
                  <button data-val="balanced" aria-selected="false">Bal</button>
                  <button data-val="cellular" aria-selected="false">Low</button>
                </div>
              </div>
              <div class="menu-row" data-row="outputs">
                <div class="menu-label">Output</div>
                <select class="field"></select>
              </div>
            </div>
            <div class="menu-sec">
              <div class="menu-row">
                <div class="menu-label">Touch</div>
                <div class="seg" data-group="touch">
                  <button data-val="direct" aria-selected="true">Direct</button>
                  <button data-val="trackpad" aria-selected="false">Trackpad</button>
                </div>
              </div>
              <div class="menu-row">
                <div class="menu-label">Keyboard</div>
                <div class="seg" data-group="kbd-mode">
                  <button data-val="direct" aria-selected="true">Direct</button>
                  <button data-val="ime" aria-selected="false">IME</button>
                </div>
              </div>
              <div class="menu-actions">
                <button class="pill-btn" data-act="paste">Send Clipboard</button>
                <button class="pill-btn" data-act="swipe-wheel">3-Finger Wheel</button>
                <button class="pill-btn" data-act="stats">Stats</button>
                <button class="pill-btn" data-act="full">Fullscreen</button>
                <button class="pill-btn" data-act="install" style="display:none">Install App</button>
              </div>
            </div>
            <div class="menu-hint">Drag pill to any edge \xB7 Ctrl+Alt+Shift+H hides</div>
          </div>
          <div class="stats">
            <button class="close" title="Close">\u2715</button>
            <div class="row"><b>Session</b><span data-s="session">\u2013</span></div>
            <div class="row"><b>Encoder</b><span data-s="encoder">\u2013</span></div>
            <div class="row"><b>Codec</b><span data-s="codec">\u2013</span></div>
            <div class="row"><b>Stream / View</b><span data-s="size">\u2013</span></div>
            <div class="row"><b>Frames</b><span data-s="frames">\u2013</span></div>
            <div class="row"><b>Frame rate</b><span><span class="value" data-s="fps">\u2013</span><svg class="graph" data-g="fps" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Frame gap</b><span data-s="interval">\u2013</span></div>
            <div class="row"><b>Bit rate</b><span><span class="value" data-s="rate">\u2013</span><svg class="graph" data-g="rate" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Latency</b><span><span class="value" data-s="latency">\u2013</span><svg class="graph" data-g="latency" viewBox="0 0 108 12" preserveAspectRatio="none"></svg></span></div>
            <div class="row"><b>Enc / Net / Dec</b><span data-s="split">\u2013</span></div>
            <div class="row"><b>Round trip</b><span data-s="rtt">\u2013</span></div>
          </div>
          <div class="overlay"></div>
        </div>
        <div class="fold-deck">
          <div class="fold-pad">Precision Trackpad \xB7 1-finger move/tap \xB7 2-finger scroll/right-click</div>
          <div class="fold-buttons">
            <button data-btn="0">Left Click</button>
            <button data-btn="1">Middle</button>
            <button data-btn="2">Right Click</button>
          </div>
        </div>
        <div class="kbd-strip">
          <div class="kbd-compose">
            <input class="kbd-compose-input" type="text" placeholder="Type or dictate prompt\u2026" enterkeyhint="send" autocomplete="off" />
            <button class="kbd-compose-send" data-act="kbd-compose-send">Send \u21B5</button>
          </div>
          <div class="kbd-strip-row">
            <div class="kbd-strip-keys">
              <button data-act="kbd-compose" title="Toggle Prompt Compose Bar">Prompt</button>
              <span class="kbd-sep"></span>
              <button data-k="Escape">Esc</button>
              <button data-k="Tab">Tab</button>
              <button data-k="Backspace" data-repeat="true">\u232B</button>
              <button data-k="Enter">\u21B5</button>
              <span class="kbd-sep"></span>
              <button data-mod="ctrl" data-latch="off">Ctrl</button>
              <button data-mod="alt" data-latch="off">Alt</button>
              <button data-mod="super" data-latch="off">Super</button>
              <button data-mod="shift" data-latch="off">Shift</button>
              <span class="kbd-sep"></span>
              <button data-combo="ControlLeft+KeyC">^C</button>
              <button data-combo="ControlLeft+KeyD">^D</button>
              <button data-combo="ControlLeft+KeyL">^L</button>
              <button data-combo="ControlLeft+KeyK">^K</button>
              <span class="kbd-sep"></span>
              <button data-k="ArrowLeft" data-repeat="true">\u2190</button>
              <button data-k="ArrowDown" data-repeat="true">\u2193</button>
              <button data-k="ArrowUp" data-repeat="true">\u2191</button>
              <button data-k="ArrowRight" data-repeat="true">\u2192</button>
              <span class="kbd-sep"></span>
              <button data-k="Home">Home</button>
              <button data-k="End">End</button>
              <button data-k="PageUp">PgUp</button>
              <button data-k="PageDown">PgDn</button>
              <button data-k="Delete" data-repeat="true">Del</button>
              <span class="kbd-sep"></span>
              <button data-act="kbd-paste">Paste</button>
            </div>
            <button class="kbd-done" data-act="kbd-done">Done</button>
          </div>
        </div>
        <textarea class="kbd-ime" inputmode="text" enterkeyhint="enter" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
      </div>
    `,this.rootEl=t.querySelector(".root"),this.viewportEl=t.querySelector(".viewport"),this.stageEl=t.querySelector(".stage"),this.canvasEl=t.querySelector("canvas"),this.cursorEl=t.querySelector(".cursor"),this.touchRingEl=t.querySelector(".touch-ring"),this.barEl=t.querySelector(".bar"),this.dotEl=t.querySelector(".dot"),this.statusEl=t.querySelector(".status"),this.hudTabEl=t.querySelector(".hud-tab"),this.menuEl=t.querySelector(".menu"),this.menuDotEl=t.querySelector(".menu-dot"),this.menuStatusEl=t.querySelector(".menu-status"),this.foldDeckEl=t.querySelector(".fold-deck"),this.foldPadEl=t.querySelector(".fold-pad"),this.kbdStripEl=t.querySelector(".kbd-strip"),this.composeEl=t.querySelector(".kbd-compose"),this.composeInputEl=t.querySelector(".kbd-compose-input"),this.imeEl=t.querySelector(".kbd-ime"),this.statsEl=t.querySelector(".stats"),this.overlayEl=t.querySelector(".overlay"),this.outputSelectEl=t.querySelector("select.field"),this.client=new I({canvas:this.canvasEl}),this.mods=new A((e,i)=>this.client.sendKey(e,i),e=>this.syncModifierButtons(e)),this.imeBridge=new P({sendText:e=>this.client.sendText(e),sendKey:(e,i)=>this.client.sendKey(e,i),sendShortcut:e=>this.client.sendShortcut(e),hasNonShiftModifier:()=>this.mods.hasNonShiftActive(),isShiftModifierActive:()=>this.mods.isShiftActive(),isModifierActive:e=>this.mods.isActive(e),consumeOneshot:()=>this.mods.consumeOneshot()}),this.input=new D({transport:{sendMotion:this.client.sendMotion,sendButton:this.client.sendButton,sendScroll:this.client.sendScroll,sendTouch:this.client.sendTouch,sendKey:this.client.sendKey,sendSwipe:this.client.sendSwipe,sendPinch:this.client.sendPinch,sendRelease:this.client.sendRelease,onVirtualCursor:(e,i,s)=>this.drawVirtualCursor(e,i,s),onHaptic:e=>{try{navigator.vibrate?.(e==="longpress"?18:8)}catch{}this.input.getMode()==="trackpad"&&(this.cursorEl.classList.add("clicked"),setTimeout(()=>this.cursorEl.classList.remove("clicked"),110))},onTouchFeedback:(e,i,s)=>this.drawTouchFeedback(e,i,s),onLocalZoom:(e,i,s)=>{this.zoomState.scale=Math.min(4,Math.max(1,this.zoomState.scale*e)),this.zoomState.scale<=1.01?this.zoomState={scale:1,panX:0,panY:0}:(this.zoomState.panX+=i,this.zoomState.panY+=s),this.layoutStream()}},getRect:()=>this.canvasEl.getBoundingClientRect(),getStreamSize:()=>this.streamSize,getLogicalSize:()=>this.logicalSize,mode:"direct"}),this.wireCanvasEvents(),this.wireFoldDeck(),this.wireMenuAndBar(),this.wireKeyboardAndIME(),this.wireClientEvents()}syncAttributes(){if(!this.prefsLoaded){this.prefsLoaded=!0;let s=rt();s.quality&&(this.quality=s.quality),s.fit&&(this.fit=s.fit),s.touchMode&&this.input.setMode(s.touchMode),typeof s.swipeWheel=="boolean"&&(this.swipeWheel=s.swipeWheel,this.input.setSwipeWheelMode(this.swipeWheel)),s.kbdMode&&(this.kbdMode=s.kbdMode),s.hud&&(this.hudAnchor={...s.hud})}let t=this.getAttribute("quality");t&&(this.quality=t);let e=this.getAttribute("fit");e&&(this.fit=e);let i=this.getAttribute("touch-mode");(i==="trackpad"||i==="direct")&&this.input.setMode(i),this.input.setLocalZoomActive(this.fit==="zoom"),this.client.configureSource({src:this.getAttribute("src")??"",token:this.getAttribute("token")??"",output:this.getAttribute("output")??""}),this.toolbarMode=this.getAttribute("toolbar")||"auto",this.applyHudVisibility(),this.updateControlsUI(),this.positionHud()}savePrefs(){at({quality:this.quality,fit:this.fit,touchMode:this.input.getMode(),swipeWheel:this.swipeWheel,kbdMode:this.kbdMode,hud:this.hudAnchor})}attachObservers(){typeof ResizeObserver<"u"&&(this.resizeObserver=new ResizeObserver(()=>this.onContainerResize()),this.resizeObserver.observe(this)),typeof document<"u"&&document.addEventListener("visibilitychange",this.onVisibilityChange),typeof window<"u"&&(window.visualViewport?.addEventListener("resize",this.onVisualViewportResize),window.visualViewport?.addEventListener("scroll",this.onVisualViewportScroll),window.addEventListener("keydown",this.onWindowKeyDown,{capture:!0}),window.addEventListener("keyup",this.onWindowKeyUp),window.addEventListener("blur",this.onWindowBlur),window.addEventListener("focus",this.onWindowFocus),window.addEventListener("beforeinstallprompt",this.onBeforeInstallPrompt),window.addEventListener("appinstalled",this.onAppInstalled)),this.onContainerResize(),this.showBar()}isCoarsePointer(){return typeof matchMedia<"u"&&matchMedia("(pointer: coarse)").matches}onContainerResize(){let t=this.getBoundingClientRect(),e=this.isCoarsePointer(),i=window.viewport?.segments,s=Z({width:t.width||window.innerWidth,height:t.height||window.innerHeight,dpr:window.devicePixelRatio||1,coarsePointer:e,segments:i});this.postureState=J(s,"auto");let o=e||this.postureState.posture!=="desktop";if(this.rootEl.classList.toggle("mobile",o),this.rootEl.classList.toggle("compact",this.postureState.compact),this.rootEl.classList.toggle("fold-tabletop",this.postureState.posture==="fold-tabletop"),o&&!this.barCollapsed&&(this.barCollapsed=!0,this.barEl.classList.add("collapsed"),this.updateControlsUI()),this.postureState.posture==="fold-tabletop"&&this.postureState.foldSplitY){let n=Math.max(180,this.postureState.foldSplitY-t.top);this.foldDeckEl.style.height=`${Math.max(150,(t.height||window.innerHeight)-n)}px`}else this.foldDeckEl.style.height="";this.layoutStream(),this.positionHud(),this.positionMenu(),this.softKeyboardOpen||this.syncViewport(!1)}onVisualViewportResize=()=>{this.updateVisualViewport(!0)};onVisualViewportScroll=()=>{this.updateVisualViewport(!1)};updateVisualViewport(t){let e=window.visualViewport;if(!e)return;let i=lt({innerHeight:window.innerHeight,vvHeight:e.height,vvOffsetTop:e.offsetTop,wasSoftKeyboardOpen:this.wasSoftKeyboardOpen,keyboardRequested:this.keyboardRequested,isResize:t});this.wasSoftKeyboardOpen=i.softKeyboardOpen,this.softKeyboardOpen=i.softKeyboardOpen,i.dismissedByUser&&(this.keyboardRequested=!1,this.composeOpen=!1,this.composeEl.classList.remove("open"),this.imeEl.blur(),this.composeInputEl.blur(),this.mods.clearAll(),this.updateControlsUI());let s=this.keyboardRequested||this.softKeyboardOpen;if(this.kbdStripEl.classList.toggle("open",s),s){this.kbdStripEl.style.bottom=`${i.stripBottom}px`;let o=this.kbdStripEl.offsetHeight||46,n=Math.max(180,Math.floor(e.height-o));this.rootEl.style.height=`${n}px`}else this.kbdStripEl.style.height="",this.kbdStripEl.style.bottom="0px",this.rootEl.style.height="";this.layoutStream(),this.positionHud(),this.positionMenu(),this.syncViewport(!0)}syncViewport(t){let e=this.viewportEl.getBoundingClientRect();!e.width||!e.height||this.client.setViewport({width:e.width,height:e.height,dpr:window.devicePixelRatio||1,quality:this.quality,fit:this.fit,posture:this.postureState.posture,immediate:t})}layoutStream(){if(!this.streamSize.width||!this.streamSize.height)return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||1,i=t.height||this.clientHeight||1,s=Math.min(e/this.streamSize.width,i/this.streamSize.height),o=Math.floor(this.streamSize.width*s),n=Math.floor(this.streamSize.height*s);this.canvasEl.style.width=`${o}px`,this.canvasEl.style.height=`${n}px`,this.stageEl.style.width=`${o}px`,this.stageEl.style.height=`${n}px`,this.fit==="zoom"&&this.zoomState.scale>1?this.stageEl.style.transform=`translate3d(${this.zoomState.panX}px, ${this.zoomState.panY}px, 0) scale(${this.zoomState.scale})`:this.stageEl.style.transform="";let r=this.input.getVirtualCursor();this.drawVirtualCursor(r.x,r.y,this.input.getMode()==="trackpad")}drawVirtualCursor(t,e,i){let s=i&&this.client.getState()==="live";if(this.cursorEl.classList.toggle("shown",s),!s)return;let o=this.stageEl.clientWidth||1,n=this.stageEl.clientHeight||1;this.cursorEl.style.left=`${(t*o).toFixed(1)}px`,this.cursorEl.style.top=`${(e*n).toFixed(1)}px`}drawTouchFeedback(t,e,i){let s=this.stageEl.clientWidth||1,o=this.stageEl.clientHeight||1;if(this.touchRingEl.style.left=`${(e*s).toFixed(1)}px`,this.touchRingEl.style.top=`${(i*o).toFixed(1)}px`,t==="drag-end"){this.touchRingEl.classList.remove("drag");return}if(t==="drag-start"||t==="drag-move"){this.touchRingEl.classList.remove("tap"),this.touchRingEl.classList.add("drag");return}this.touchRingTimer!==null&&clearTimeout(this.touchRingTimer),this.touchRingEl.classList.remove("drag","tap"),this.touchRingEl.offsetWidth,this.touchRingEl.classList.add("tap"),this.touchRingTimer=setTimeout(()=>{this.touchRingEl.classList.remove("tap"),this.touchRingTimer=null},250)}showBar(){this.applyHudVisibility(),this.hideTimer!==null&&(clearTimeout(this.hideTimer),this.hideTimer=null)}applyHudVisibility(){if(this.toolbarMode==="hidden"){this.barEl.style.display="none",this.hudTabEl.classList.remove("shown"),this.menuEl.classList.remove("open");return}this.barEl.style.display="";let t=this.hudAnchor.hidden;this.barEl.classList.toggle("hidden",t),this.hudTabEl.classList.toggle("shown",t),t&&this.menuEl.classList.remove("open"),this.positionHud()}setHudHidden(t){this.hudAnchor={...this.hudAnchor,hidden:t},this.applyHudVisibility(),this.savePrefs(),this.focusInputTarget()}toggleHudHidden(){this.toolbarMode!=="hidden"&&this.setHudHidden(!this.hudAnchor.hidden)}positionHud(){if(this.isDraggingHud)return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||(typeof window<"u"?window.innerWidth:0),i=t.height||this.clientHeight||(typeof window<"u"?window.innerHeight:0);if(e<=0||i<=0)return;let s=this.barEl.offsetWidth||120,o=this.barEl.offsetHeight||38,n=z(this.hudAnchor,s,o,e,i,10);this.hudRect=n,this.barEl.style.setProperty("--hud-x",`${n.left}px`),this.barEl.style.setProperty("--hud-y",`${n.top}px`);let r=this.hudAnchor.edge,l=Math.min(1,Math.max(0,this.hudAnchor.ratio)),c=r==="left"||r==="right",d=c?22:56,u=c?56:22,h=12,f=r==="left"?0:r==="right"?Math.max(0,e-d):Math.round(h+l*Math.max(0,e-d-2*h)),p=r==="top"?0:r==="bottom"?Math.max(0,i-u):Math.round(h+l*Math.max(0,i-u-2*h));this.hudTabEl.dataset.edge=r,this.hudTabEl.style.setProperty("--tab-x",`${f}px`),this.hudTabEl.style.setProperty("--tab-y",`${p}px`)}positionMenu(){if(!this.menuEl.classList.contains("open"))return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||(typeof window<"u"?window.innerWidth:0),i=t.height||this.clientHeight||(typeof window<"u"?window.innerHeight:0);if(e<=0||i<=0)return;let s=this.barEl.offsetWidth||120,o=this.barEl.offsetHeight||38,n=this.menuEl.offsetWidth||300,r=this.menuEl.offsetHeight||320,l=ot({left:this.hudRect.left,top:this.hudRect.top,width:s,height:o},n,r,e,i,8,10);this.menuEl.style.setProperty("--menu-x",`${l.left}px`),this.menuEl.style.setProperty("--menu-y",`${l.top}px`)}focusCanvas(){if(!this.overlayEl.classList.contains("open"))try{this.canvasEl.focus({preventScroll:!0})}catch{this.canvasEl.focus()}}resetImeBuffer(t=w){this.imeEl.value!==t&&(this.imeEl.value=t);try{let e=t.length;this.imeEl.setSelectionRange(e,e)}catch{}}focusIme(){if(!this.overlayEl.classList.contains("open")){this.resetImeBuffer(w);try{this.imeEl.focus({preventScroll:!0})}catch{this.imeEl.focus()}this.resetImeBuffer(w)}}focusInputTarget(t=!1){this.overlayEl.classList.contains("open")||(this.keyboardRequested||!this.isCoarsePointer()&&this.kbdMode==="ime"||t?this.focusIme():this.focusCanvas())}wireCanvasEvents(){this.canvasEl.addEventListener("pointerdown",r=>{r.pointerType!=="touch"&&this.focusInputTarget();try{this.canvasEl.setPointerCapture(r.pointerId)}catch{}r.preventDefault(),this.menuEl.classList.contains("open")&&this.menuEl.classList.remove("open"),this.input.handlePointerDown({pointerId:r.pointerId,pointerType:r.pointerType,button:r.button,clientX:r.clientX,clientY:r.clientY,now:r.timeStamp||performance.now()})}),this.canvasEl.addEventListener("pointermove",r=>{this.input.handlePointerMove({pointerId:r.pointerId,pointerType:r.pointerType,clientX:r.clientX,clientY:r.clientY,now:r.timeStamp||performance.now()})});let t=r=>{r.preventDefault(),this.input.handlePointerUp({pointerId:r.pointerId,pointerType:r.pointerType,button:r.button,clientX:r.clientX,clientY:r.clientY,cancelled:r.type==="pointercancel",now:r.timeStamp||performance.now()})};this.canvasEl.addEventListener("pointerup",t),this.canvasEl.addEventListener("pointercancel",t),this.canvasEl.addEventListener("contextmenu",r=>r.preventDefault()),this.canvasEl.addEventListener("auxclick",r=>r.preventDefault()),this.canvasEl.addEventListener("wheel",r=>{r.preventDefault();let l=r;this.input.handleWheel({deltaX:l.deltaX,deltaY:l.deltaY,deltaMode:l.deltaMode,ctrlKey:l.ctrlKey,wheelDeltaX:l.wheelDeltaX,wheelDeltaY:l.wheelDeltaY})},{passive:!1});let e=this.ownerDocument,i=0,s=r=>{let l=r;r.preventDefault(),i=0,this.input.handleSafariGesture("start",l.scale??1,l.rotation??i)},o=r=>{let l=r;r.preventDefault(),this.input.handleSafariGesture("change",l.scale??1,l.rotation??i),i=l.rotation??i},n=r=>{let l=r;r.preventDefault(),this.input.handleSafariGesture("end",l.scale??1,l.rotation??i)};e.addEventListener("gesturestart",s),e.addEventListener("gesturechange",o),e.addEventListener("gestureend",n),this.gestureCleanup=()=>{e.removeEventListener("gesturestart",s),e.removeEventListener("gesturechange",o),e.removeEventListener("gestureend",n)}}wireFoldDeck(){this.foldPadEl.addEventListener("pointerdown",e=>{try{this.foldPadEl.setPointerCapture(e.pointerId)}catch{}e.preventDefault(),this.input.handlePointerDown({pointerId:e.pointerId,pointerType:"touch",button:e.button,clientX:e.clientX,clientY:e.clientY,now:e.timeStamp||performance.now(),forceTrackpad:!0})}),this.foldPadEl.addEventListener("pointermove",e=>{this.input.handlePointerMove({pointerId:e.pointerId,pointerType:"touch",clientX:e.clientX,clientY:e.clientY,now:e.timeStamp||performance.now(),forceTrackpad:!0})});let t=e=>{e.preventDefault(),this.input.handlePointerUp({pointerId:e.pointerId,pointerType:"touch",button:e.button,clientX:e.clientX,clientY:e.clientY,cancelled:e.type==="pointercancel",now:e.timeStamp||performance.now(),forceTrackpad:!0})};this.foldPadEl.addEventListener("pointerup",t),this.foldPadEl.addEventListener("pointercancel",t),this.foldDeckEl.querySelectorAll("button[data-btn]").forEach(e=>{let i=Number(e.dataset.btn),s=b[i];if(!s)return;e.addEventListener("pointerdown",n=>{n.preventDefault(),this.client.sendButton(!0,s)});let o=n=>{n.preventDefault(),this.client.sendButton(!1,s)};e.addEventListener("pointerup",o),e.addEventListener("pointercancel",o)})}wireMenuAndBar(){this.barEl.addEventListener("pointerdown",t=>{if(t.button===2)return;let e=t.pointerId,i=t.clientX,s=t.clientY,o=this.hudRect.left,n=this.hudRect.top,r=!1,l=h=>{if(window.removeEventListener("pointermove",c),window.removeEventListener("pointerup",d),window.removeEventListener("pointercancel",u),this.dragCleanup=null,!r)return;this.isDraggingHud=!1,this.barEl.classList.remove("dragging");let f=this.viewportEl.getBoundingClientRect(),p=f.width||window.innerWidth,m=f.height||window.innerHeight,x=this.barEl.offsetWidth||120,k=this.barEl.offsetHeight||38;if(!h){let E=st(this.hudRect.left,this.hudRect.top,x,k,p,m,10);this.hudAnchor={edge:E.edge,ratio:E.ratio,hidden:!1},this.savePrefs()}this.positionHud(),this.suppressBarClickUntil=performance.now()+80,this.focusInputTarget()},c=h=>{if(h.pointerId!==e)return;let f=h.clientX-i,p=h.clientY-s;if(!r){if(Math.hypot(f,p)<=6)return;r=!0,this.isDraggingHud=!0,this.barEl.classList.add("dragging"),this.menuEl.classList.remove("open")}let m=this.viewportEl.getBoundingClientRect(),x=m.width||window.innerWidth,k=m.height||window.innerHeight,E=this.barEl.offsetWidth||120,L=this.barEl.offsetHeight||38,B=F(o+f,n+p,E,L,x,k,10);this.hudRect=B,this.barEl.style.setProperty("--hud-x",`${B.left}px`),this.barEl.style.setProperty("--hud-y",`${B.top}px`)},d=h=>{h.pointerId===e&&l(!1)},u=h=>{h.pointerId===e&&l(!0)};this.dragCleanup?.(),window.addEventListener("pointermove",c),window.addEventListener("pointerup",d),window.addEventListener("pointercancel",u),this.dragCleanup=()=>l(!0)}),this.hudTabEl.addEventListener("pointerdown",t=>{if(t.button===2)return;t.preventDefault();let e=t.pointerId,i=t.clientX,s=t.clientY,o=this.hudAnchor.ratio,n=!1,r=u=>{window.removeEventListener("pointermove",l),window.removeEventListener("pointerup",c),window.removeEventListener("pointercancel",d),this.dragCleanup=null,this.hudTabEl.classList.remove("dragging"),n&&(u||this.savePrefs(),this.suppressTabClickUntil=performance.now()+80,this.focusInputTarget())},l=u=>{if(u.pointerId!==e)return;let h=u.clientX-i,f=u.clientY-s;if(!n){if(Math.hypot(h,f)<=6)return;n=!0,this.hudTabEl.classList.add("dragging")}let p=this.viewportEl.getBoundingClientRect(),m=p.width||window.innerWidth,x=p.height||window.innerHeight,k=this.hudAnchor.edge==="left"||this.hudAnchor.edge==="right",E=k?Math.max(1,x-56-24):Math.max(1,m-56-24),L=k?f:h;this.hudAnchor={...this.hudAnchor,ratio:Math.min(1,Math.max(0,o+L/E))},this.positionHud()},c=u=>{u.pointerId===e&&r(!1)},d=u=>{u.pointerId===e&&r(!0)};this.dragCleanup?.(),window.addEventListener("pointermove",l),window.addEventListener("pointerup",c),window.addEventListener("pointercancel",d),this.dragCleanup=()=>r(!0)}),this.hudTabEl.addEventListener("click",()=>{performance.now()<this.suppressTabClickUntil||this.setHudHidden(!1)}),this.barEl.addEventListener("click",t=>{if(performance.now()<this.suppressBarClickUntil)return;let e=t.target.closest("button[data-act]");if(!e)return;let i=e.dataset.act;if(i==="kbd"){this.toggleSoftKeyboard();return}else if(i==="collapse")this.barCollapsed=!this.barCollapsed,this.barEl.classList.toggle("collapsed",this.barCollapsed),this.updateControlsUI(),this.positionHud(),this.positionMenu(),this.focusInputTarget();else if(i==="menu"){let s=!this.menuEl.classList.contains("open");this.menuEl.classList.toggle("open",s),this.showBar(),s?this.positionMenu():this.focusInputTarget()}else i==="hide"&&this.setHudHidden(!0)}),this.menuEl.addEventListener("click",async t=>{let e=t.target.closest(".seg button");if(e){let o=e.parentElement?.dataset.group,n=e.dataset.val??"";o==="fit"?(this.fit=n,this.input.setLocalZoomActive(this.fit==="zoom"),this.fit!=="zoom"&&(this.zoomState={scale:1,panX:0,panY:0}),this.layoutStream(),this.syncViewport(!0)):o==="touch"?this.input.setMode(n):o==="quality"?(this.quality=n,this.syncViewport(!0)):o==="kbd-mode"&&(this.kbdMode=n==="ime"?"ime":"direct"),this.updateControlsUI(),this.savePrefs(),this.focusInputTarget(this.kbdMode==="ime"&&!this.isCoarsePointer());return}let i=t.target.closest("button[data-act]");if(!i)return;let s=i.dataset.act;if(s==="close-menu")this.menuEl.classList.remove("open"),this.focusInputTarget();else if(s==="hide")this.setHudHidden(!0);else if(s==="stats")this.statsEl.classList.toggle("open"),this.menuEl.classList.remove("open"),this.updateControlsUI(),this.focusInputTarget();else if(s==="swipe-wheel")this.swipeWheel=!this.swipeWheel,this.input.setSwipeWheelMode(this.swipeWheel),this.updateControlsUI(),this.savePrefs(),this.focusInputTarget();else if(s==="full"){if(this.menuEl.classList.remove("open"),document.fullscreenElement)await document.exitFullscreen();else{await this.requestFullscreen();try{await navigator.keyboard?.lock()}catch{}}this.updateControlsUI(),this.focusInputTarget()}else if(s==="paste")await this.pasteClipboard(!1),this.menuEl.classList.remove("open"),this.focusInputTarget();else if(s==="install"){let o=this.installPrompt;if(o){this.menuEl.classList.remove("open");try{await o.prompt(),(await o.userChoice).outcome==="accepted"&&(this.installPrompt=null)}catch{}this.updateControlsUI()}this.focusInputTarget()}}),this.outputSelectEl.addEventListener("change",()=>{this.outputSelectEl.value&&this.client.selectOutput(this.outputSelectEl.value),this.focusInputTarget()}),this.statsEl.querySelector(".close").addEventListener("click",()=>{this.statsEl.classList.remove("open"),this.updateControlsUI(),this.focusInputTarget()})}async pasteClipboard(t){try{let e=await navigator.clipboard.readText();if(!e)return;t?(this.client.sendText(e),this.mods.consumeOneshot()):this.client.sendClipboard(e)}catch{}}toggleSoftKeyboard(t){let e=t??!this.keyboardRequested;this.keyboardRequested=e,this.kbdStripEl.classList.toggle("open",e||this.softKeyboardOpen),e?this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme():(this.composeOpen=!1,this.composeEl.classList.remove("open"),this.imeEl.blur(),this.composeInputEl.blur(),this.mods.clearAll(),this.focusInputTarget()),this.updateControlsUI(),this.updateVisualViewport(!1)}sendComposeText(){let t=this.composeInputEl.value;t&&this.client.sendText(t),this.client.sendShortcut(["Enter"]),this.mods.consumeOneshot(),this.composeInputEl.value="",this.composeInputEl.focus({preventScroll:!0})}wireKeyboardAndIME(){this.imeEl.value=this.imeBridge.initialValue(),this.imeEl.addEventListener("focus",()=>{this.imeBridge.isComposing()||this.resetImeBuffer(w)}),this.imeEl.addEventListener("compositionstart",()=>{this.imeBridge.onCompositionStart()}),this.imeEl.addEventListener("compositionupdate",()=>{this.imeBridge.onCompositionUpdate(this.imeEl.value)}),this.imeEl.addEventListener("compositionend",()=>{let i=this.imeBridge.onCompositionEnd(this.imeEl.value);this.resetImeBuffer(i)}),this.composeInputEl.addEventListener("keydown",i=>{i.key==="Enter"&&!i.shiftKey&&!i.isComposing?(i.preventDefault(),this.sendComposeText()):i.key==="Escape"&&(i.preventDefault(),this.composeOpen=!1,this.composeEl.classList.remove("open"),this.updateControlsUI(),this.updateVisualViewport(!1),this.focusIme())}),this.imeEl.addEventListener("beforeinput",i=>{let s=this.imeBridge.onBeforeInput(i.inputType,i.data);s.handled&&(i.preventDefault(),s.nextValue!==void 0&&this.resetImeBuffer(s.nextValue))}),this.imeEl.addEventListener("input",()=>{let i=this.imeBridge.onInput(this.imeEl.value);i!==null&&this.resetImeBuffer(i)}),this.imeEl.addEventListener("keydown",i=>{this.imeBridge.onKeyDown(i).handled&&i.preventDefault()}),this.imeEl.addEventListener("paste",i=>{let s=i.clipboardData?.getData("text");s&&(i.preventDefault(),this.client.sendText(s),this.mods.consumeOneshot(),this.resetImeBuffer(w))});let t=i=>{i.dataset.k&&(this.client.sendShortcut([i.dataset.k]),this.mods.consumeOneshot())},e=()=>{this.kbdRepeatCleanup?.(),this.kbdRepeatCleanup=null};this.kbdStripEl.addEventListener("mousedown",i=>{i.target.closest("button")&&i.preventDefault()}),this.kbdStripEl.addEventListener("pointerdown",i=>{let s=i.target.closest("button");if(!s||(i.preventDefault(),s.dataset.repeat!=="true"||!s.dataset.k))return;e(),this.suppressStripClick=!0,t(s);let o=null,n=setTimeout(()=>{o=setInterval(()=>t(s),55)},380),r=()=>{clearTimeout(n),o!==null&&clearInterval(o),s.removeEventListener("pointerup",r),s.removeEventListener("pointercancel",r),s.removeEventListener("pointerleave",r),window.removeEventListener("blur",r),this.kbdRepeatCleanup===r&&(this.kbdRepeatCleanup=null)};s.addEventListener("pointerup",r),s.addEventListener("pointercancel",r),s.addEventListener("pointerleave",r),window.addEventListener("blur",r),this.kbdRepeatCleanup=r}),this.kbdStripEl.addEventListener("click",async i=>{let s=i.target.closest("button");if(s){if(this.suppressStripClick&&s.dataset.repeat==="true"){this.suppressStripClick=!1,this.keyboardRequested&&(this.composeOpen&&this.shadowRoot?.activeElement!==this.composeInputEl?this.composeInputEl.focus({preventScroll:!0}):!this.composeOpen&&this.shadowRoot?.activeElement!==this.imeEl&&this.focusIme());return}if(this.suppressStripClick=!1,s.dataset.mod)this.mods.cycle(s.dataset.mod);else if(s.dataset.combo)this.client.sendShortcut(s.dataset.combo.split("+")),this.mods.consumeOneshot();else if(s.dataset.k)t(s);else if(s.dataset.act==="kbd-compose"){this.composeOpen=!this.composeOpen,this.composeEl.classList.toggle("open",this.composeOpen),this.updateControlsUI(),this.updateVisualViewport(!1),this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme();return}else if(s.dataset.act==="kbd-compose-send"){this.sendComposeText();return}else if(s.dataset.act==="kbd-paste")await this.pasteClipboard(!0);else if(s.dataset.act==="kbd-done"){this.toggleSoftKeyboard(!1);return}this.keyboardRequested&&(this.composeOpen&&this.shadowRoot?.activeElement!==this.composeInputEl?this.composeInputEl.focus({preventScroll:!0}):!this.composeOpen&&this.shadowRoot?.activeElement!==this.imeEl&&this.focusIme())}})}handleGlobalShortcut(t){if(t.ctrlKey&&t.shiftKey&&t.altKey){if(t.code==="KeyS")return t.preventDefault(),t.stopImmediatePropagation(),this.statsEl.classList.toggle("open"),this.updateControlsUI(),!0;if(t.code==="KeyH")return t.preventDefault(),t.stopImmediatePropagation(),this.toggleHudHidden(),!0;if(t.code==="KeyV")return t.preventDefault(),t.stopImmediatePropagation(),this.pasteClipboard(!0),!0;if(t.code==="KeyK")return t.preventDefault(),t.stopImmediatePropagation(),this.kbdMode=this.kbdMode==="ime"?"direct":"ime",this.updateControlsUI(),this.savePrefs(),this.focusInputTarget(this.kbdMode==="ime"&&!this.isCoarsePointer()),!0}return t.code==="Escape"&&this.menuEl.classList.contains("open")?(t.preventDefault(),t.stopImmediatePropagation(),this.menuEl.classList.remove("open"),this.focusInputTarget(),!0):!1}onWindowKeyDown=t=>{if(this.handleGlobalShortcut(t)||this.overlayEl.classList.contains("open")||t.isComposing||t.keyCode===229)return;let e=t.composedPath();if(e.includes(this.imeEl)||e.some(o=>o instanceof HTMLInputElement||o instanceof HTMLTextAreaElement||o instanceof HTMLSelectElement||o instanceof HTMLElement&&o.isContentEditable))return;let i=document.activeElement;(i===this||i===document.body||i===document.documentElement||e.includes(this.canvasEl))&&this.input.handleKeyEvent(t.code,!0,t.repeat)&&t.preventDefault()};onWindowKeyUp=t=>{t.composedPath().includes(this.imeEl)||this.input.handleKeyEvent(t.code,!1,!1)&&t.preventDefault()};onWindowBlur=()=>{this.kbdRepeatCleanup?.(),this.mods.clearAll(),this.input.releaseAll()};onVisibilityChange=()=>{typeof document<"u"&&document.hidden&&(this.kbdRepeatCleanup?.(),this.mods.clearAll(),this.input.releaseAll())};onWindowFocus=async()=>{try{let t=navigator.permissions;if(!t||(await t.query({name:"clipboard-read"})).state!=="granted")return;let i=await navigator.clipboard.readText();i&&i!==this.lastSyncedClip&&(this.lastSyncedClip=i,this.client.sendClipboard(i))}catch{}};syncModifierButtons(t){this.kbdStripEl.querySelectorAll("button[data-mod]").forEach(e=>{e.dataset.latch=t[e.dataset.mod]??"off"})}updateControlsUI(){this.barEl.querySelector('button[data-act="kbd"]').setAttribute("aria-pressed",String(this.keyboardRequested||this.kbdMode==="ime"));let e=this.kbdStripEl.querySelector('button[data-act="kbd-compose"]');e&&e.setAttribute("aria-pressed",String(this.composeOpen)),this.menuEl.querySelectorAll(".seg").forEach(r=>{let l=r.dataset.group,c=l==="fit"?this.fit:l==="touch"?this.input.getMode():l==="kbd-mode"?this.kbdMode:this.quality;r.querySelectorAll("button").forEach(d=>{d.setAttribute("aria-selected",String(d.dataset.val===c))})});let i=this.menuEl.querySelector('button[data-act="swipe-wheel"]');i&&i.setAttribute("aria-pressed",String(this.swipeWheel));let s=this.menuEl.querySelector('button[data-act="stats"]');s&&s.setAttribute("aria-pressed",String(this.statsEl.classList.contains("open")));let o=this.menuEl.querySelector('button[data-act="full"]');if(o){let r=typeof document<"u"&&!!document.fullscreenElement;o.setAttribute("aria-pressed",String(r))}let n=this.menuEl.querySelector('button[data-act="install"]');n&&(n.style.display=this.installPrompt?"":"none")}onBeforeInstallPrompt=t=>{t.preventDefault(),this.installPrompt=t,this.updateControlsUI()};onAppInstalled=()=>{this.installPrompt=null,this.updateControlsUI()};setStatusText(t,e){this.statusEl.textContent=t,this.menuStatusEl.textContent=t,e&&(this.dotEl.className=`dot ${e}`,this.menuDotEl.className=`dot menu-dot ${e}`)}wireClientEvents(){this.client.addEventListener("state",t=>{let{state:e,reason:i}=t.detail;if(e==="connecting")this.setStatusText("Connecting\u2026",e),this.overlayEl.classList.remove("open");else if(e==="live")this.setStatusText("Syncing stream\u2026",e),this.overlayEl.classList.remove("open"),this.barCollapsed=!0,this.barEl.classList.add("collapsed"),this.menuEl.classList.remove("open"),this.updateControlsUI(),this.showBar(),this.isCoarsePointer()||this.focusInputTarget();else if(e==="disconnected")this.setStatusText("Reconnecting\u2026",e),this.showBar();else if(e==="auth_required")this.setStatusText("Auth required",e),this.showAuthPrompt();else if(e==="unsupported"){this.setStatusText("Unsupported",e);let s=typeof location<"u"?`https://${location.hostname}:${location.port||443}/`:"";this.overlayEl.innerHTML=`<div class="card"><h2>${i==="insecure-context"?"Open the secure address":"Unsupported Browser"}</h2><p>${i==="insecure-context"?`WebCodecs requires HTTPS on remote hosts. Open <a href="${s}">${s}</a> and accept the certificate.`:"This browser does not support WebCodecs VideoDecoder (H.264)."}</p></div>`,this.overlayEl.classList.add("open")}this.drawVirtualCursor(this.input.getVirtualCursor().x,this.input.getVirtualCursor().y,this.input.getMode()==="trackpad")}),this.client.addEventListener("config",t=>{let e=t.detail;this.streamSize={width:e.width,height:e.height},this.logicalSize={width:e.logicalWidth??e.width,height:e.logicalHeight??e.height},this.layoutStream()}),this.client.addEventListener("outputs",t=>{this.updateOutputsDropdown(t.detail.outputs,t.detail.activeOutput)}),this.client.addEventListener("cursor",t=>{this.canvasEl.style.cursor=t.detail.name}),this.client.addEventListener("clipboard",async t=>{try{document.hasFocus()&&await navigator.clipboard.writeText(t.detail.text)}catch{}}),this.client.addEventListener("stats",t=>this.renderStats(t.detail))}showAuthPrompt(){this.overlayEl.innerHTML=`
      <div class="card">
        <h2>Authentication Required</h2>
        <p>Enter the Proscenium remote access token for this compositor session.</p>
        <form>
          <input type="password" placeholder="Access token" autocomplete="off" required />
          <button class="primary" type="submit">Connect</button>
        </form>
      </div>
    `,this.overlayEl.classList.add("open");let t=this.overlayEl.querySelector("form"),e=this.overlayEl.querySelector("input");setTimeout(()=>e.focus(),20),t.addEventListener("submit",i=>{i.preventDefault();let s=e.value.trim();s&&(this.setAttribute("token",s),this.client.configureSource({token:s}),this.client.connect())})}updateOutputsDropdown(t,e){let i=this.menuEl.querySelector('[data-row="outputs"]');i.style.display=t.length>0?"flex":"none",this.outputSelectEl.replaceChildren(...t.map(s=>{let o=document.createElement("option");return o.value=s.name,o.textContent=`${s.name} (${s.width}\xD7${s.height} @ ${s.scale}x)`,o.selected=s.name===e,o}))}renderStats(t){let e=n=>this.statsEl.querySelector(`[data-s="${n}"]`),i=n=>n===null?"\u2013":`${n<10?n.toFixed(1):Math.round(n)} ms`;if(t.state==="live"&&t.config){let n=t.config,r=t.latencyMs!==null?` \xB7 ~${Math.round(t.latencyMs)} ms`:"";this.setStatusText(`${n.logicalWidth??n.width}\xD7${n.logicalHeight??n.height} \xB7 ${t.fps} fps${r}`)}let s=t.totals.uptimeSeconds?` <span class="dim">\xB7 ${xt(t.totals.uptimeSeconds)}</span>`:"";if(e("session").innerHTML=`${t.state}${s}`,t.config){let n=t.config,r=/vaapi|nvenc|v4l2m2m|qsv|vulkan|videotoolbox/.test(n.encoder);e("encoder").innerHTML=`${n.encoder} <span class="dim">(${r?"hw":"sw"})</span>`,e("codec").innerHTML=wt(n.codec);let l=this.canvasEl.getBoundingClientRect(),c=window.devicePixelRatio||1;e("size").textContent=`${n.width}\xD7${n.height} / ${Math.round(l.width*c)}\xD7${Math.round(l.height*c)}@${c}x`}e("frames").textContent=`${t.totals.frames} ok / ${t.totals.dropped} drop / ${t.totals.keys} key (${Et(t.totals.bytes)})`,e("fps").textContent=`${t.fps} fps`,e("interval").textContent=t.gapAvgMs===null?"\u2013 (still)":`avg ${t.gapAvgMs.toFixed(1)} ms \xB7 max ${Math.round(t.gapMaxMs)} ms`,e("rate").textContent=`${t.mbps>=10?t.mbps.toFixed(0):t.mbps.toFixed(2)} Mb/s`,e("latency").textContent=t.latencyMs===null?"\u2013":`${Math.round(t.latencyMs)} ms`;let o=t.roundTripMs===null?null:t.roundTripMs/2;e("split").textContent=`${i(t.serverMs)} / ${i(o)} / ${i(t.decodeMs)}`,e("rtt").textContent=i(t.roundTripMs),U(this.statsEl.querySelector('[data-g="fps"]'),t.history.fps,"#3ea6ff",30),U(this.statsEl.querySelector('[data-g="rate"]'),t.history.rate,"#ff4e45",1),U(this.statsEl.querySelector('[data-g="latency"]'),t.history.latency,"#ffd23f",30)}};function W(a="proscenium-remote"){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,H)}typeof window<"u"&&typeof customElements<"u"&&W();export{et as DEFAULT_HUD_ANCHOR,g as EVDEV_KEYS,v as GESTURE_PHASE,w as IME_SENTINEL,y as INPUT_OP,P as ImeTextBridge,K as MODIFIER_KEYCODES,b as MOUSE_BUTTONS,A as ModifierDeck,D as PointerInputController,I as ProsceniumRemote,H as ProsceniumRemoteElement,it as REMOTE_PREFS_STORAGE_KEY,T as TOUCH_PHASE,bt as charToEvdevCode,F as clampHudPosition,ot as computeMenuPlacement,lt as computeSoftKeyboardLayout,tt as computeViewportRequest,Z as detectPosture,gt as diffTextDelta,q as encodeButton,R as encodeGesture,X as encodeKey,_ as encodeKeyframe,V as encodeMotion,S as encodePacket,Q as encodePing,G as encodeRelease,Y as encodeScroll,$ as encodeTouch,rt as loadRemotePrefs,j as parseVideoFrame,ht as quantizeScale,W as registerRemoteElement,J as resolveEffectivePosture,z as resolveHudRect,ut as resolveQualityCap,O as resolveRemoteUrls,at as saveRemotePrefs,st as snapHudToEdge};
