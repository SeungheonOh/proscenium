var y={MOTION:1,BUTTON:2,SCROLL:3,KEY:4,RELEASE:5,KEYFRAME:6,SWIPE:7,PINCH:8,PING:9,TOUCH:10},v={BEGIN:0,UPDATE:1,END:2,CANCEL:3},C={DOWN:0,MOTION:1,UP:2,CANCEL:3},b=[272,274,273,275,276],m={Escape:1,Digit1:2,Digit2:3,Digit3:4,Digit4:5,Digit5:6,Digit6:7,Digit7:8,Digit8:9,Digit9:10,Digit0:11,Minus:12,Equal:13,Backspace:14,Tab:15,KeyQ:16,KeyW:17,KeyE:18,KeyR:19,KeyT:20,KeyY:21,KeyU:22,KeyI:23,KeyO:24,KeyP:25,BracketLeft:26,BracketRight:27,Enter:28,ControlLeft:29,KeyA:30,KeyS:31,KeyD:32,KeyF:33,KeyG:34,KeyH:35,KeyJ:36,KeyK:37,KeyL:38,Semicolon:39,Quote:40,Backquote:41,ShiftLeft:42,Backslash:43,KeyZ:44,KeyX:45,KeyC:46,KeyV:47,KeyB:48,KeyN:49,KeyM:50,Comma:51,Period:52,Slash:53,ShiftRight:54,NumpadMultiply:55,AltLeft:56,Space:57,CapsLock:58,F1:59,F2:60,F3:61,F4:62,F5:63,F6:64,F7:65,F8:66,F9:67,F10:68,NumLock:69,ScrollLock:70,Numpad7:71,Numpad8:72,Numpad9:73,NumpadSubtract:74,Numpad4:75,Numpad5:76,Numpad6:77,NumpadAdd:78,Numpad1:79,Numpad2:80,Numpad3:81,Numpad0:82,NumpadDecimal:83,IntlBackslash:86,F11:87,F12:88,IntlRo:89,NumpadEnter:96,ControlRight:97,NumpadDivide:98,PrintScreen:99,AltRight:100,Home:102,ArrowUp:103,PageUp:104,ArrowLeft:105,ArrowRight:106,End:107,ArrowDown:108,PageDown:109,Insert:110,Delete:111,NumpadEqual:117,Pause:119,NumpadComma:121,IntlYen:124,MetaLeft:125,MetaRight:126,ContextMenu:127,F13:183,F14:184,F15:185,F16:186,F17:187,F18:188,F19:189,F20:190,F21:191,F22:192,F23:193,F24:194};function M(r,t,e,i,s=!1){let o=new DataView(new ArrayBuffer(12));return o.setUint8(0,r),o.setUint8(1,t?1:0),s?o.setUint32(4,e>>>0,!0):o.setFloat32(4,Number.isFinite(e)?e:0,!0),o.setFloat32(8,Number.isFinite(i)?i:0,!0),o.buffer}function W(r,t){return M(y.MOTION,0,Math.min(1,Math.max(0,r)),Math.min(1,Math.max(0,t)))}function X(r,t){return M(y.BUTTON,r,t,0,!0)}function $(r,t,e,i=0){let s=M(y.SCROLL,r,t,e),o=Math.min(65535,Math.max(0,Math.round(i)));return new DataView(s).setUint16(2,o,!0),s}function _(r,t,e,i,s=0){let o=new DataView(new ArrayBuffer(12));return o.setUint8(0,y.TOUCH),o.setUint8(1,r&255),o.setUint8(2,t&255),o.setUint8(3,Math.min(255,Math.max(0,Math.round(s)))),o.setFloat32(4,Math.min(1,Math.max(0,Number.isFinite(e)?e:0)),!0),o.setFloat32(8,Math.min(1,Math.max(0,Number.isFinite(i)?i:0)),!0),o.buffer}function G(r,t){return M(y.KEY,r,t,0,!0)}function Q(){return M(y.RELEASE,0,0,0)}function j(){return M(y.KEYFRAME,0,0,0)}function Z(r){return M(y.PING,0,r,0,!0)}function F(r,t,e,i){let s=r===y.PINCH?4:2,o=new DataView(new ArrayBuffer(4+4*s));o.setUint8(0,r),o.setUint8(1,t),o.setUint8(2,e);for(let n=0;n<s;n++){let a=r===y.PINCH&&n===0?1:0;o.setFloat32(4+4*n,i[n]??a,!0)}return o.buffer}function J(r){if(r.byteLength<13)return null;let t=new Uint8Array(r);if(t[0]!==1)return null;let e=t[1]===1,i=(t[2]|t[3]<<8)/10,s=Math.round(new DataView(r).getFloat64(4,!0)*1e3);return{key:e,serverMs:i,timestampUs:s,payload:t.subarray(12)}}var vt=/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;function O(r,t,e){let i=e??(typeof globalThis<"u"&&"location"in globalThis&&globalThis.location?.href?globalThis.location.href:"https://localhost/"),s=(r??"").trim();s?!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)&&!s.startsWith("/")&&(s=(i.startsWith("http:")?"http://":"https://")+s):s=i;let o=new URL(s,i);o.protocol==="ws:"?o.protocol="http:":o.protocol==="wss:"&&(o.protocol="https:");let n=o.pathname.replace(/\/+$/,"");n=n.replace(/\/(?:ws|index\.html|api\/info)$/,"");let a=`${o.origin}${n}`,l=`${a}/api/info`,d=o.protocol==="https:"?"wss:":"ws:",u=new URL(`${d}//${o.host}${n}/ws`),h=["proscenium.v2"],c=!1,p=t?.trim()??"";return p&&(vt.test(p)?h.push(`auth.${p}`):(u.searchParams.set("token",p),c=!0)),{httpBase:a,infoUrl:l,wsUrl:u.toString(),origin:o.origin,wsProtocols:h,queryAuthUsed:c}}function E(r,t,e){return Math.min(e,Math.max(t,r))}function tt(r){let t=Math.max(1,r.width),e=Math.max(1,r.height),i=(r.segments??[]).map(n=>({...n}));if(i.length===2){let[n,a]=i;if(n&&a){if(a.top>=n.top+n.height-12||n.top>=a.top+a.height-12){let l=n.top<=a.top?n:a;return{posture:"fold-tabletop",segments:i,compact:!1,foldSplitY:Math.round(l.top+l.height)}}if(a.left>=n.left+n.width-12||n.left>=a.left+a.width-12)return{posture:"fold-book",segments:i,compact:!1}}}let s=e/t;return!!r.coarsePointer||t<=960?t<=520&&s>=1.35?{posture:"mobile-cover",segments:i,compact:!0}:{posture:"mobile-unfolded",segments:i,compact:e<500}:{posture:"desktop",segments:i,compact:!1}}function et(r,t){return t==="desktop"?{posture:"desktop",segments:[],compact:!1}:t==="mobile"?r.posture==="fold-tabletop"||r.posture==="fold-book"?r:{posture:r.compact?"mobile-cover":"mobile-unfolded",segments:r.segments,compact:r.compact}:r}function yt(r,t,e){let i=r;switch(i==="auto"&&(!!e?.saveData||e?.effectiveType==="slow-2g"||e?.effectiveType==="2g"||e?.effectiveType==="3g"||typeof e?.downlinkMbps=="number"&&e.downlinkMbps>0&&e.downlinkMbps<3?i="cellular":i="crisp"),i){case"cellular":return{maxWidth:1280,maxHeight:1280,fps:30,bitrate:2e3,maxScale:1.5};case"balanced":return{maxWidth:1920,maxHeight:1600,fps:60,bitrate:6e3,maxScale:2};default:{if(r==="auto"&&t!=="desktop"){let s=t==="mobile-cover";return{maxWidth:s?1600:1920,maxHeight:1600,fps:60,bitrate:s?3500:4500,maxScale:1.75}}return{maxWidth:2560,maxHeight:1600,fps:60,bitrate:t==="desktop"?16e3:8e3,maxScale:2.5}}}}function wt(r,t=2.5){let e=E(Number.isFinite(r)?r:1,1,t);return E(Math.round(e*4)/4,1,t)}function it(r){let t=yt(r.quality,r.posture,r.net);if(r.fit!=="match")return{maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:t.bitrate};let e=E(Math.round(r.width),320,3840),i=E(Math.round(r.height),320,2160),s=wt(r.dpr,t.maxScale);for(;s>1&&(Math.round(e*s)>t.maxWidth||Math.round(i*s)>t.maxHeight);)s=Math.max(1,s-.25);return{width:e,height:i,scale:s,maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:t.bitrate}}var L={scale:1,healthySeconds:0,cooldownSeconds:2};function st(r,t){let e=Math.max(0,Number.isFinite(t.dtSeconds)?t.dtSeconds:1),i=Math.max(0,r.cooldownSeconds-e),s=t.roundTripMs,o=t.droppedDelta>=2||t.queueSize>=4||s!==null&&s>=220,n=t.droppedDelta>=1||t.queueSize>=2||s!==null&&s>=140;if(o)return i<=0?{scale:E(Math.round(r.scale*.72*100)/100,.35,1),healthySeconds:0,cooldownSeconds:3}:{scale:r.scale,healthySeconds:0,cooldownSeconds:i};if(n)return i<=0&&(t.droppedDelta>=1||s!==null&&s>=165)?{scale:E(Math.round(r.scale*.85*100)/100,.45,1),healthySeconds:0,cooldownSeconds:4}:{scale:r.scale,healthySeconds:0,cooldownSeconds:i};if(!(t.droppedDelta===0&&t.queueSize<=1&&(s===null||s<85)))return{scale:r.scale,healthySeconds:0,cooldownSeconds:i};let l=r.healthySeconds+e;return r.scale<1&&i<=0&&l>=6?{scale:E(Math.round((r.scale+.15)*100)/100,.35,1),healthySeconds:0,cooldownSeconds:3}:{scale:r.scale,healthySeconds:l,cooldownSeconds:i}}function A(r,t){let e=E(r,500,4e4)*E(t,.35,1),i=Math.round(e/200)*200;return E(i,800,4e4)}var z={ctrl:m.ControlLeft,alt:m.AltLeft,super:m.MetaLeft,shift:m.ShiftLeft},I=class{states={ctrl:"off",alt:"off",super:"off",shift:"off"};sendKey;onChange;constructor(t,e){this.sendKey=t,this.onChange=e}getStates(){return{...this.states}}hasActive(){return Object.values(this.states).some(t=>t!=="off")}hasNonShiftActive(){return this.states.ctrl!=="off"||this.states.alt!=="off"||this.states.super!=="off"}isShiftActive(){return this.states.shift!=="off"}isActive(t){return this.states[t]!=="off"}cycle(t){let e=this.states[t],i=e==="off"?"oneshot":e==="oneshot"?"locked":"off";this.states[t]=i;let s=z[t];return e==="off"&&i!=="off"?this.sendKey(!0,s):e!=="off"&&i==="off"&&this.sendKey(!1,s),this.onChange?.(this.getStates()),i}consumeOneshot(){let t=!1;for(let e of Object.keys(this.states))this.states[e]==="oneshot"&&(this.states[e]="off",this.sendKey(!1,z[e]),t=!0);t&&this.onChange?.(this.getStates())}clearAll(){let t=!1;for(let e of Object.keys(this.states))this.states[e]!=="off"&&(this.states[e]="off",this.sendKey(!1,z[e]),t=!0);t&&this.onChange?.(this.getStates())}},xt=220,V=8,St=340,Tt=36,Et=12,kt=300,Mt=340,Ct=14,ot=340,Dt=18,nt=220,rt=12,Lt=16,P=class{mode="trackpad";swipeWheelMode=!1;localZoomActive=!1;heldKeys=new Set;metaHeldKeys=new Set;touches=new Map;transport;getRect;getStreamSize;getLogicalSize;cursorX=.5;cursorY=.5;gesture=null;directButtonDown=!1;directScrolling=!1;directDragging=!1;directLongPressTimer=null;lastDirectTap=null;scrollAxisLock="none";scrollSent=!1;lastScrollAt=0;multiScrollOriginX=0;multiScrollOriginY=0;touchSlots=new Map;lastTouchAt=0;nativeTouchDownAt=0;nativeTouchMoved=!1;nativeTouchMaxFingers=0;directDragPointerId=null;directDragFromDoubleTap=!1;directDragStartedAt=0;directDragStartX=0;directDragStartY=0;directDragMoved=!1;trackpadDragging=!1;trackpadDragStartedAt=0;trackpadDragStartX=0;trackpadDragStartY=0;trackpadDragMoved=!1;lastTapAt=-1/0;singleTouchMoved=!1;multiTouchDownAt=0;multiTouchMaxFingers=0;multiTouchMoved=!1;threeFingerMoved=!1;wheelGesture=null;safariAngle=0;constructor(t){this.transport=t.transport,this.getRect=t.getRect,this.getStreamSize=t.getStreamSize,this.getLogicalSize=t.getLogicalSize,t.mode&&(this.mode=t.mode)}getMode(){return this.mode}setMode(t){this.mode!==t&&(this.cancelTouches(),this.mode=t,this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,t==="trackpad"))}setSwipeWheelMode(t){this.swipeWheelMode=t}setLocalZoomActive(t){this.localZoomActive=t}getVirtualCursor(){return{x:this.cursorX,y:this.cursorY}}clamp01(t){return Math.min(1,Math.max(0,t))}toNormalized(t,e){let i=this.getRect(),s=this.clamp01((t-i.left)/(i.width||1)),o=this.clamp01((e-i.top)/(i.height||1));return[s,o]}toStreamDelta(t,e){let i=this.getRect(),s=this.getStreamSize(),o=s.width||i.width||1,n=s.height||i.height||1;return[t*o/(i.width||1),e*n/(i.height||1)]}cancelGesture(t){if(!this.gesture)return;let e=this.gesture;this.gesture=null,e.kind==="swipe"?this.transport.sendSwipe(t?v.CANCEL:v.END,e.fingers):e.kind==="pinch"&&!this.localZoomActive&&this.transport.sendPinch(t?v.CANCEL:v.END,e.fingers)}measureTouches(){let t=[...this.touches.values()],e=Math.max(1,t.length),i=0,s=0;for(let d of t)i+=d.x,s+=d.y;let o=t[0],n=t[1],a=o&&n?Math.hypot(n.x-o.x,n.y-o.y):0,l=o&&n?Math.atan2(n.y-o.y,n.x-o.x)*180/Math.PI:0;return{x:i/e,y:s/e,distance:a,angle:l,fingers:t.length}}clearDirectTimer(){this.directLongPressTimer!==null&&(clearTimeout(this.directLongPressTimer),this.directLongPressTimer=null)}toLogicalScrollDelta(t,e){let i=this.getRect(),s=this.getLogicalSize?.();if(s&&s.width>0&&s.height>0&&i.width>0&&i.height>0){let o=Math.min(2.4,Math.max(1,s.width/i.width)),n=Math.min(2.4,Math.max(1,s.height/i.height));return[t*o,e*n]}return[t,e]}resolveAxisLock(t,e){if(this.scrollAxisLock!=="none")return;let i=Math.abs(t),s=Math.abs(e);Math.hypot(i,s)<V||(s>=i*1.35?this.scrollAxisLock="vertical":i>=s*1.35?this.scrollAxisLock="horizontal":this.scrollAxisLock="free")}nextDt(t,e,i){return t?Math.min(i,Math.max(1,Math.round(e-t))):0}allocTouchSlot(t){let e=this.touchSlots.get(t);if(e!==void 0)return e;let i=new Set(this.touchSlots.values());for(let s=0;s<Lt;s++)if(!i.has(s))return this.touchSlots.set(t,s),s;return null}cancelNativeTouches(t){if(!(!this.transport.sendTouch||this.touchSlots.size===0)){for(let[e,i]of this.touchSlots){let s=this.touches.get(e),[o,n]=s?this.toNormalized(s.x,s.y):[this.cursorX,this.cursorY],a=this.nextDt(this.lastTouchAt,t,255);this.lastTouchAt=t,this.transport.sendTouch(C.CANCEL,i,o,n,a)}this.touchSlots.clear(),this.lastTouchAt=0}}emitTouchScroll(t,e,i){this.scrollAxisLock==="vertical"?t=0:this.scrollAxisLock==="horizontal"&&(e=0);let[s,o]=this.toLogicalScrollDelta(t,e),n=-s||0,a=-o||0;if(n===0&&a===0)return;let l=this.nextDt(this.lastScrollAt,i,65535);this.lastScrollAt=i,this.scrollSent=!0,this.transport.sendScroll(!1,n,a,l)}finishTouchScroll(t=performance.now()){if(this.scrollSent){let e=this.nextDt(this.lastScrollAt,t,65535);this.scrollSent=!1,this.transport.sendScroll(!1,0,0,e)}this.lastScrollAt=0,this.scrollAxisLock="none"}startMultiTouch(t){this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1,this.finishTouchScroll(),this.directButtonDown&&(this.transport.sendButton(!1,b[0]),this.directButtonDown=!1),this.trackpadDragging&&(this.transport.sendButton(!1,b[0]),this.trackpadDragging=!1),this.cancelGesture(!0);let e=this.measureTouches();if(this.multiScrollOriginX=e.x,this.multiScrollOriginY=e.y,this.multiTouchMaxFingers=Math.max(this.multiTouchMaxFingers,e.fingers),this.multiTouchDownAt===0&&(this.multiTouchDownAt=t),e.fingers>=3){this.multiTouchMaxFingers===3&&(this.threeFingerMoved=!1);let i=Math.min(e.fingers,5);this.gesture={kind:"swipe",fingers:i,startDistance:e.distance,lastDistance:e.distance,lastAngle:e.angle,lastCenterX:e.x,lastCenterY:e.y,accumSpread:0},this.transport.sendSwipe(v.BEGIN,i)}else this.gesture={kind:"scroll",fingers:2,startDistance:e.distance,lastDistance:e.distance,lastAngle:e.angle,lastCenterX:e.x,lastCenterY:e.y,accumSpread:0}}moveMultiTouch(t,e){let i=this.gesture;if(!i)return;let s=this.measureTouches(),o=s.x-i.lastCenterX,n=s.y-i.lastCenterY,a=s.distance-i.lastDistance;if(i.accumSpread+=Math.abs(a),(Math.hypot(o,n)>2||Math.abs(a)>2)&&(this.multiTouchMoved=!0),this.multiTouchMaxFingers===3&&!this.threeFingerMoved){for(let l of this.touches.values())if(Math.hypot(l.x-l.startX,l.y-l.startY)>=Dt){this.threeFingerMoved=!0;break}}if(i.kind==="scroll"&&(Math.abs(s.distance-i.startDistance)>28&&i.accumSpread>Math.hypot(o,n)*1.4?(this.finishTouchScroll(t),i.kind="pinch",this.localZoomActive||this.transport.sendPinch(v.BEGIN,2)):(this.resolveAxisLock(s.x-this.multiScrollOriginX,s.y-this.multiScrollOriginY),this.emitTouchScroll(o,n,t))),i.kind==="pinch")if(this.localZoomActive){let l=i.lastDistance>1?s.distance/i.lastDistance:1;this.transport.onLocalZoom?.(l,o,n)}else{let[l,d]=this.toStreamDelta(o,n),u=s.angle-i.lastAngle;u>180&&(u-=360),u<-180&&(u+=360);let h=i.startDistance>1?s.distance/i.startDistance:1;this.transport.sendPinch(v.UPDATE,2,h,u,l,d)}else if(i.kind==="swipe"){let[l,d]=this.toStreamDelta(o,n);this.transport.sendSwipe(v.UPDATE,i.fingers,l,d)}i.lastCenterX=s.x,i.lastCenterY=s.y,i.lastDistance=s.distance,i.lastAngle=s.angle}applyTrackpadDelta(t,e,i){let s=Math.hypot(t,e);if(s===0)return;let o=s/Math.max(4,i),n=Math.min(2.6,Math.max(.9,.95+o*.65)),a=this.getRect(),l=t*n/Math.max(320,a.width||640),d=e*n/Math.max(320,a.height||640);this.cursorX=this.clamp01(this.cursorX+l),this.cursorY=this.clamp01(this.cursorY+d),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,!0)}handlePointerDown(t){let e=t.now??performance.now();if(this.scrollAxisLock="none",t.pointerType!=="touch"){let[a,l]=this.toNormalized(t.clientX,t.clientY);this.cursorX=a,this.cursorY=l,this.transport.sendMotion(a,l);let d=b[t.button];d&&this.transport.sendButton(!0,d);return}this.touches.set(t.pointerId,{id:t.pointerId,x:t.clientX,y:t.clientY,startX:t.clientX,startY:t.clientY,lastX:t.clientX,lastY:t.clientY,lastT:e});let i=!!(t.forceTrackpad||this.mode==="trackpad");if(!i&&!!this.transport.sendTouch){if(this.directDragging)return;if(this.touches.size>=3||this.touches.size===2&&this.localZoomActive){this.lastDirectTap=null,this.cancelNativeTouches(e),this.startMultiTouch(e);return}if(this.touches.size===1){if(this.lastDirectTap&&e-this.lastDirectTap.at<St&&Math.hypot(t.clientX-this.lastDirectTap.x,t.clientY-this.lastDirectTap.y)<Tt){this.lastDirectTap=null,this.directDragging=!0,this.directButtonDown=!0,this.directDragPointerId=t.pointerId,this.directDragFromDoubleTap=!0,this.directDragStartedAt=e,this.directDragStartX=t.clientX,this.directDragStartY=t.clientY,this.directDragMoved=!1;let[l,d]=this.toNormalized(t.clientX,t.clientY);this.cursorX=l,this.cursorY=d,this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",l,d),this.transport.sendMotion(l,d),this.transport.sendButton(!0,b[0]);return}this.nativeTouchDownAt=e,this.nativeTouchMoved=!1,this.nativeTouchMaxFingers=1}else this.nativeTouchMaxFingers=Math.max(this.nativeTouchMaxFingers,this.touches.size),this.lastDirectTap=null;let a=this.allocTouchSlot(t.pointerId);if(a!==null){let[l,d]=this.toNormalized(t.clientX,t.clientY);this.cursorX=l,this.cursorY=d;let u=this.touchSlots.size===1?0:this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=e,this.transport.sendTouch(C.DOWN,a,l,d,u)}return}if(this.touches.size>=2){this.startMultiTouch(e);return}if(this.singleTouchMoved=!1,this.multiTouchDownAt=0,this.multiTouchMaxFingers=1,this.multiTouchMoved=!1,i){e-this.lastTapAt<Mt&&(this.lastTapAt=-1/0,this.trackpadDragging=!0,this.trackpadDragStartedAt=e,this.trackpadDragStartX=t.clientX,this.trackpadDragStartY=t.clientY,this.trackpadDragMoved=!1,this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]),this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",this.cursorX,this.cursorY)),this.transport.onVirtualCursor?.(this.cursorX,this.cursorY,!0);return}this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1;let[o,n]=this.toNormalized(t.clientX,t.clientY);if(this.cursorX=o,this.cursorY=n,this.transport.sendMotion(o,n),this.lastDirectTap&&e-this.lastDirectTap.at<260&&Math.hypot(t.clientX-this.lastDirectTap.x,t.clientY-this.lastDirectTap.y)<28){this.lastDirectTap=null,this.directDragging=!0,this.directButtonDown=!0,this.directDragFromDoubleTap=!0,this.directDragStartedAt=e,this.directDragStartX=t.clientX,this.directDragStartY=t.clientY,this.directDragMoved=!1,this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]);return}this.directLongPressTimer=setTimeout(()=>{this.directLongPressTimer=null,!(this.touches.size!==1||this.directScrolling||this.singleTouchMoved)&&(this.directDragging=!0,this.directButtonDown=!0,this.directDragFromDoubleTap=!1,this.transport.onHaptic?.("longpress"),this.transport.onTouchFeedback?.("drag-start",this.cursorX,this.cursorY),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]))},xt)}handlePointerMove(t){let e=t.now??performance.now();if(t.pointerType!=="touch"){let[h,c]=this.toNormalized(t.clientX,t.clientY);this.cursorX=h,this.cursorY=c,this.transport.sendMotion(h,c);return}let i=this.touches.get(t.pointerId);if(!i)return;let s=t.clientX-i.lastX,o=t.clientY-i.lastY,n=Math.max(1,e-i.lastT);if(i.x=t.clientX,i.y=t.clientY,i.lastX=t.clientX,i.lastY=t.clientY,i.lastT=e,this.touches.size>=2&&this.gesture){this.moveMultiTouch(e,n);return}let a=this.touchSlots.get(t.pointerId);if(a!==void 0&&!t.forceTrackpad&&this.mode==="direct"&&this.transport.sendTouch){Math.hypot(i.x-i.startX,i.y-i.startY)>=Et&&(this.nativeTouchMoved=!0);let[h,c]=this.toNormalized(t.clientX,t.clientY);this.cursorX=h,this.cursorY=c;let p=this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=e,this.transport.sendTouch(C.MOTION,a,h,c,p);return}let l=!!(t.forceTrackpad||this.mode==="trackpad"),d=Math.hypot(i.x-i.startX,i.y-i.startY);if(d>=(l?Ct:V)&&!this.singleTouchMoved&&(this.singleTouchMoved=!0),l){this.applyTrackpadDelta(s,o,n),this.trackpadDragging&&(Math.hypot(t.clientX-this.trackpadDragStartX,t.clientY-this.trackpadDragStartY)>=rt&&(this.trackpadDragMoved=!0),this.transport.onTouchFeedback?.("drag-move",this.cursorX,this.cursorY));return}if(this.directDragging&&this.directButtonDown){if(this.directDragPointerId!==null&&this.directDragPointerId!==t.pointerId)return;Math.hypot(t.clientX-this.directDragStartX,t.clientY-this.directDragStartY)>=rt&&(this.directDragMoved=!0);let[h,c]=this.toNormalized(t.clientX,t.clientY);this.cursorX=h,this.cursorY=c,this.transport.onTouchFeedback?.("drag-move",h,c),this.transport.sendMotion(h,c);return}if(!this.directScrolling&&d>=V){this.clearDirectTimer(),this.directScrolling=!0,this.resolveAxisLock(i.x-i.startX,i.y-i.startY),this.emitTouchScroll(s,o,e);return}this.directScrolling&&this.emitTouchScroll(s,o,e)}handlePointerUp(t){let e=t.now??performance.now();if(t.pointerType!=="touch"){let n=b[t.button];n&&this.transport.sendButton(!1,n);return}let i=this.touches.get(t.pointerId);this.touches.delete(t.pointerId);let s=this.touchSlots.get(t.pointerId);if(s!==void 0&&!t.forceTrackpad&&this.transport.sendTouch){this.touchSlots.delete(t.pointerId);let[n,a]=this.toNormalized(t.clientX,t.clientY);this.cursorX=n,this.cursorY=a;let l=this.nextDt(this.lastTouchAt,e,255);this.lastTouchAt=this.touchSlots.size>0?e:0,this.transport.sendTouch(t.cancelled?C.CANCEL:C.UP,s,n,a,l),this.touches.size===0&&(!t.cancelled&&this.nativeTouchMaxFingers===1&&!this.nativeTouchMoved&&e-this.nativeTouchDownAt<kt?(this.lastDirectTap={at:e,x:t.clientX,y:t.clientY},this.transport.onTouchTap?.(n,a,{tapCount:1,now:e})):this.lastDirectTap=null,this.nativeTouchDownAt=0,this.nativeTouchMoved=!1,this.nativeTouchMaxFingers=0,this.multiTouchDownAt=0,this.multiTouchMaxFingers=0,this.multiTouchMoved=!1,this.threeFingerMoved=!1);return}if(this.gesture){let n=!t.cancelled&&this.multiTouchMaxFingers===3&&!this.threeFingerMoved&&e-this.multiTouchDownAt<ot;if(this.touches.size>=2){if(n){this.cancelGesture(!0);return}this.startMultiTouch(e);return}let a=!t.cancelled&&this.multiTouchMaxFingers===2&&!this.multiTouchMoved&&e-this.multiTouchDownAt<260,l=this.gesture.kind==="scroll";this.cancelGesture(!!t.cancelled||n),a?(this.transport.onHaptic?.("tap"),this.transport.sendButton(!0,b[2]),this.transport.sendButton(!1,b[2])):l&&this.touches.size===0&&this.finishTouchScroll(e),this.touches.size===0&&(n&&(this.transport.onHaptic?.("tap"),this.transport.onThreeFingerTap?.()),this.multiTouchDownAt=0,this.multiTouchMaxFingers=0,this.multiTouchMoved=!1,this.threeFingerMoved=!1);return}if(this.multiTouchMaxFingers>=2){if(this.touches.size===0){let n=!t.cancelled&&this.multiTouchMaxFingers===3&&!this.threeFingerMoved&&e-this.multiTouchDownAt<ot;this.multiTouchDownAt=0,this.multiTouchMaxFingers=0,this.multiTouchMoved=!1,this.threeFingerMoved=!1,n&&(this.transport.onHaptic?.("tap"),this.transport.onThreeFingerTap?.())}return}if(this.trackpadDragging){let n=!t.cancelled&&!this.trackpadDragMoved&&e-this.trackpadDragStartedAt<nt;this.trackpadDragging=!1,this.trackpadDragMoved=!1,this.transport.onTouchFeedback?.("drag-end",this.cursorX,this.cursorY),this.transport.sendButton(!1,b[0]),n&&this.transport.onTouchTap?.(this.cursorX,this.cursorY,{tapCount:2,now:e});return}if(t.forceTrackpad||this.mode==="trackpad"){!t.cancelled&&!this.singleTouchMoved&&this.multiTouchMaxFingers<=1&&i&&(this.lastTapAt=e,this.transport.onHaptic?.("tap"),this.transport.sendMotion(this.cursorX,this.cursorY),this.transport.sendButton(!0,b[0]),this.transport.sendButton(!1,b[0]),this.transport.onTouchTap?.(this.cursorX,this.cursorY,{tapCount:1,now:e}));return}if(this.clearDirectTimer(),this.directDragging||this.directButtonDown){if(this.directDragPointerId!==null&&this.directDragPointerId!==t.pointerId&&this.touches.size>0)return;let n=!t.cancelled&&this.directDragFromDoubleTap&&!this.directDragMoved&&e-this.directDragStartedAt<nt;this.directDragPointerId=null,this.directDragging=!1,this.directButtonDown=!1,this.directDragFromDoubleTap=!1,this.directDragMoved=!1,this.transport.onTouchFeedback?.("drag-end",this.cursorX,this.cursorY),this.transport.sendButton(!1,b[0]),n&&this.transport.onTouchTap?.(this.cursorX,this.cursorY,{tapCount:2,now:e});return}if(this.directScrolling){this.directScrolling=!1,this.finishTouchScroll(e);return}if(!t.cancelled&&!this.singleTouchMoved&&this.multiTouchMaxFingers<=1){let[n,a]=this.toNormalized(t.clientX,t.clientY);this.cursorX=n,this.cursorY=a,this.lastDirectTap={at:e,x:t.clientX,y:t.clientY},this.transport.onHaptic?.("tap"),this.transport.onTouchFeedback?.("tap",n,a),this.transport.sendMotion(n,a),this.transport.sendButton(!0,b[0]),this.transport.sendButton(!1,b[0]),this.transport.onTouchTap?.(n,a,{tapCount:1,now:e})}}handleWheel(t){if(t.ctrlKey&&!this.heldKeys.has(m.ControlLeft)&&!this.heldKeys.has(m.ControlRight)){this.stepWheelGesture(y.PINCH,2,o=>{o.scale*=Math.exp(-t.deltaY/100),this.transport.sendPinch(v.UPDATE,2,o.scale,0,0,0)});return}let e=t.wheelDeltaY??0,i=t.wheelDeltaX??0,s=t.deltaMode!==0||(e&&e%120===0||i&&i%120===0)&&Math.max(Math.abs(t.deltaX),Math.abs(t.deltaY))>=40;if(this.swipeWheelMode&&!s){this.stepWheelGesture(y.SWIPE,3,()=>{this.transport.sendSwipe(v.UPDATE,3,-t.deltaX,-t.deltaY)});return}if(s){let o=t.deltaMode===1?3:t.deltaMode===2?1:null,n=o?t.deltaX/o:-i/120,a=o?t.deltaY/o:-e/120;this.transport.sendScroll(!0,n,a)}else this.transport.sendScroll(!1,t.deltaX,t.deltaY)}handleSafariGesture(t,e,i){t==="start"?(this.safariAngle=0,this.transport.sendPinch(v.BEGIN,2)):t==="change"?(this.transport.sendPinch(v.UPDATE,2,e,i-this.safariAngle,0,0),this.safariAngle=i):this.transport.sendPinch(v.END,2)}handleKeyEvent(t,e,i){let s=m[t];if(!s)return!1;if(e&&i)return!0;let o=s===m.MetaLeft||s===m.MetaRight;if(e)this.heldKeys.add(s),!o&&(this.heldKeys.has(m.MetaLeft)||this.heldKeys.has(m.MetaRight))&&this.metaHeldKeys.add(s);else if(this.heldKeys.delete(s),this.metaHeldKeys.delete(s),o){for(let n of this.metaHeldKeys)this.heldKeys.delete(n)&&this.transport.sendKey(!1,n);this.metaHeldKeys.clear()}return this.transport.sendKey(e,s),!0}stepWheelGesture(t,e,i){this.wheelGesture&&this.wheelGesture.type!==t&&this.endWheelGesture(),this.wheelGesture||(this.wheelGesture={type:t,fingers:e,scale:1,timer:setTimeout(()=>this.endWheelGesture(),150)},t===y.PINCH?this.transport.sendPinch(v.BEGIN,e):this.transport.sendSwipe(v.BEGIN,e)),i(this.wheelGesture),clearTimeout(this.wheelGesture.timer),this.wheelGesture.timer=setTimeout(()=>this.endWheelGesture(),150)}endWheelGesture(){if(!this.wheelGesture)return;let t=this.wheelGesture;clearTimeout(t.timer),this.wheelGesture=null,t.type===y.PINCH?this.transport.sendPinch(v.END,t.fingers):this.transport.sendSwipe(v.END,t.fingers)}cancelTouches(){this.cancelNativeTouches(performance.now()),this.finishTouchScroll(),this.clearDirectTimer(),this.directScrolling=!1,this.directDragging=!1,this.directDragPointerId=null,this.directDragFromDoubleTap=!1,this.directDragMoved=!1,this.trackpadDragMoved=!1,this.lastDirectTap=null,this.nativeTouchDownAt=0,this.nativeTouchMoved=!1,this.nativeTouchMaxFingers=0,this.multiTouchDownAt=0,this.multiTouchMaxFingers=0,this.multiTouchMoved=!1,this.threeFingerMoved=!1,this.touches.clear(),this.directButtonDown&&(this.directButtonDown=!1,this.transport.onTouchFeedback?.("drag-end",this.cursorX,this.cursorY),this.transport.sendButton(!1,b[0])),this.trackpadDragging&&(this.trackpadDragging=!1,this.transport.sendButton(!1,b[0])),this.cancelGesture(!0)}releaseAll(){this.heldKeys.clear(),this.metaHeldKeys.clear(),this.cancelTouches(),this.endWheelGesture(),this.transport.sendRelease()}};var at={edge:"bottom",ratio:1,hidden:!1},lt="proscenium.remote.prefs.v1";function k(r,t,e){return Math.min(e,Math.max(t,r))}function N(r,t,e,i,s,o,n=10){let a=Math.max(n,s-e-n),l=Math.max(n,o-i-n);return{left:Math.round(k(r,n,a)),top:Math.round(k(t,n,l))}}function U(r,t,e,i,s,o=10){let n=k(Number.isFinite(r.ratio)?r.ratio:1,0,1),a=Math.max(o,i-t-o),l=Math.max(o,s-e-o);switch(r.edge){case"top":return{left:Math.round(o+n*(a-o)),top:o};case"bottom":return{left:Math.round(o+n*(a-o)),top:Math.round(l)};case"left":return{left:o,top:Math.round(o+n*(l-o))};case"right":return{left:Math.round(a),top:Math.round(o+n*(l-o))}}}function dt(r,t,e,i,s,o,n=10){let a=N(r,t,e,i,s,o,n),l=Math.max(n,s-e-n),d=Math.max(n,o-i-n),u=Math.abs(a.left-n),h=Math.abs(l-a.left),c=Math.abs(a.top-n),p=Math.abs(d-a.top),f=Math.min(u,h,c,p),g;f===p?g="bottom":f===c?g="top":f===h?g="right":g="left";let x=Math.max(1,l-n),T=Math.max(1,d-n),S=k(g==="top"||g==="bottom"?(a.left-n)/x:(a.top-n)/T,0,1);return{...U({edge:g,ratio:S,hidden:!1},e,i,s,o,n),edge:g,ratio:S}}function ct(r,t,e,i,s,o=8,n=10){let a=r.top-n,l=s-n-(r.top+r.height),d=r.left-n,u=i-n-(r.left+r.width),h=r.left+r.width/2,p=r.top+r.height/2>=s/2,f;p&&a>=e+o?f="above":!p&&l>=e+o?f="below":a>=e+o?f="above":l>=e+o?f="below":u>=t+o&&u>=d?f="right":d>=t+o?f="left":f=a>=l?"above":"below";let g,x;f==="above"?(g=h>=i/2?r.left+r.width-t:r.left,x=r.top-o-e):f==="below"?(g=h>=i/2?r.left+r.width-t:r.left,x=r.top+r.height+o):f==="right"?(g=r.left+r.width+o,x=r.top+r.height/2-e/2):(g=r.left-o-t,x=r.top+r.height/2-e/2);let T=Math.max(n,i-t-n),S=Math.max(n,s-e-n);return{left:Math.round(k(g,n,T)),top:Math.round(k(x,n,S)),placement:f}}function ht(r){if(r!==void 0)return r;try{if(typeof globalThis<"u"&&"localStorage"in globalThis)return globalThis.localStorage}catch{}return null}function ut(r){try{let e=(r!==void 0?r:ht())?.getItem(lt);if(!e)return{};let i=JSON.parse(e);if(!i||typeof i!="object")return{};let s={};if((i.quality==="auto"||i.quality==="crisp"||i.quality==="balanced"||i.quality==="cellular")&&(s.quality=i.quality),(i.fit==="match"||i.fit==="contain"||i.fit==="zoom")&&(s.fit=i.fit),(i.touchMode==="direct"||i.touchMode==="trackpad")&&(s.touchMode=i.touchMode),typeof i.swipeWheel=="boolean"&&(s.swipeWheel=i.swipeWheel),(i.kbdMode==="direct"||i.kbdMode==="ime")&&(s.kbdMode=i.kbdMode),typeof i.smartKbd=="boolean"&&(s.smartKbd=i.smartKbd),i.hud&&typeof i.hud=="object"){let o=i.hud;(o.edge==="left"||o.edge==="right"||o.edge==="top"||o.edge==="bottom")&&typeof o.ratio=="number"&&Number.isFinite(o.ratio)&&(s.hud={edge:o.edge,ratio:k(o.ratio,0,1),hidden:!!o.hidden})}return s}catch{return{}}}function pt(r,t){try{(t!==void 0?t:ht())?.setItem(lt,JSON.stringify(r))}catch{}}function ft(r){let t=Math.max(0,r.innerHeight-r.vvHeight),e=t>120,i=r.isResize&&r.wasSoftKeyboardOpen&&t<80&&r.keyboardRequested,s=Math.max(0,r.innerHeight-(r.vvHeight+r.vvOffsetTop));return{keyboardHeight:t,softKeyboardOpen:e,dismissedByUser:i,stripBottom:s}}function At(r){let t=r.trim().toLowerCase();return t==="text"||t==="vertical-text"||t==="xterm"||t==="ibeam"}function mt(r){return!r.enabled||r.keyboardAlreadyOpen?!1:r.inputKind==="text"?!0:r.inputKind==="terminal"?r.tapCount>=2:At(r.cursor)}function It(r){return!r||r<=0?"":r<1e3?`${(r/1e3).toFixed(1)}s`:`${Math.ceil(r/1e3)}s`}function gt(r){let{state:t,hasRenderedFrame:e,frameReadyThisConnection:i,celebratingConnected:s,warmSession:o,attempt:n=0,retryInMs:a}=r;if(t==="auth_required"||t==="unsupported")return{phase:"hidden",edgeGlow:"none",edgeVisible:!1,canvasStale:!1,canvasVisible:e,hudText:t==="auth_required"?"Auth required":"Unsupported",dotState:"down",showRetry:!1};if(t==="idle")return{phase:"idle",edgeGlow:"none",edgeVisible:!1,canvasStale:e,canvasVisible:e,hudText:"Disconnected",dotState:"idle",showRetry:!0};if(t==="disconnected"){let l=It(a);return{phase:"reconnecting",edgeGlow:"warm",edgeVisible:!0,canvasStale:e,canvasVisible:e,hudText:l?`Reconnecting \xB7 ${l}`:"Reconnecting\u2026",dotState:"reconnecting",showRetry:!0}}return t==="connecting"?o||e||n>0?{phase:"reconnecting",edgeGlow:"warm",edgeVisible:!0,canvasStale:e,canvasVisible:e,hudText:n>1?`Reconnecting #${n}\u2026`:"Reconnecting\u2026",dotState:"reconnecting",showRetry:!1}:{phase:"connecting",edgeGlow:"cool",edgeVisible:!0,canvasStale:!1,canvasVisible:!1,hudText:"Connecting\u2026",dotState:"connecting",showRetry:!1}:i?s?{phase:"connected",edgeGlow:"emerald",edgeVisible:!0,canvasStale:!1,canvasVisible:!0,hudText:"Connected",dotState:"live",showRetry:!1}:{phase:"live",edgeGlow:"none",edgeVisible:!1,canvasStale:!1,canvasVisible:!0,hudText:"Live",dotState:"live",showRetry:!1}:{phase:"syncing",edgeGlow:"cool",edgeVisible:!0,canvasStale:e,canvasVisible:e,hudText:o?"Resuming\u2026":"Syncing\u2026",dotState:"syncing",showRetry:!1}}var w="\u200B\u200B",Pt={" ":"Space","-":"Minus",_:"Minus","=":"Equal","+":"Equal","[":"BracketLeft","{":"BracketLeft","]":"BracketRight","}":"BracketRight","\\":"Backslash","|":"Backslash",";":"Semicolon",":":"Semicolon","'":"Quote",'"':"Quote","`":"Backquote","~":"Backquote",",":"Comma","<":"Comma",".":"Period",">":"Period","/":"Slash","?":"Slash"};function Rt(r){if(!r||r.length!==1)return null;if(/^[a-zA-Z]$/.test(r))return m[`Key${r.toUpperCase()}`]??null;if(/^[0-9]$/.test(r))return m[`Digit${r}`]??null;let t=Pt[r];return t?m[t]??null:null}var bt={Backspace:"Backspace",Delete:"Delete",Enter:"Enter",Tab:"Tab",Escape:"Escape",ArrowUp:"ArrowUp",ArrowDown:"ArrowDown",ArrowLeft:"ArrowLeft",ArrowRight:"ArrowRight",Home:"Home",End:"End",PageUp:"PageUp",PageDown:"PageDown",Insert:"Insert",F1:"F1",F2:"F2",F3:"F3",F4:"F4",F5:"F5",F6:"F6",F7:"F7",F8:"F8",F9:"F9",F10:"F10",F11:"F11",F12:"F12"};function Ht(r,t){let e=Array.from(r),i=Array.from(t),s=0,o=Math.min(e.length,i.length);for(;s<o&&e[s]===i[s];)s++;return{backspaces:e.length-s,insert:i.slice(s).join("")}}var R=class{composing=!1;composedText="";pendingDeleteWord=!1;sink;constructor(t){this.sink=t}initialValue(){return w}isComposing(){return this.composing}onCompositionStart(){this.composing=!0,this.composedText=""}onCompositionUpdate(t){this.composing&&this.flushCompositionDelta(t)}onCompositionEnd(t){return this.composing=!1,this.flushCompositionDelta(t),this.composedText="",w}onBeforeInput(t,e){return this.composing?{handled:!1}:t==="deleteWordBackward"?(this.pendingDeleteWord=!0,{handled:!1}):t==="insertFromPaste"&&e?(this.sink.sendText(e),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):t==="insertLineBreak"||t==="insertParagraph"?(this.sink.sendShortcut(["Enter"]),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):t==="deleteContentForward"?(this.sink.sendShortcut(["Delete"]),this.sink.consumeOneshot(),{handled:!0,nextValue:w}):{handled:!1}}onInput(t){return this.composing?(this.flushCompositionDelta(t),null):(this.flushValue(t),w)}onKeyDown(t){if(this.composing||t.isComposing||t.key==="Process"||t.key==="Unidentified")return{handled:!1};let e=bt[t.key]??bt[t.code],i=t.ctrlKey||t.altKey||t.metaKey,s=t.ctrlKey&&t.altKey;if(e){let o=this.buildEventChord(t,e);return this.sink.sendShortcut(o),this.sink.consumeOneshot(),{handled:!0}}if(i&&!s&&m[t.code]){let o=this.buildEventChord(t,t.code);return this.sink.sendShortcut(o),this.sink.consumeOneshot(),{handled:!0}}return{handled:!1}}buildEventChord(t,e){let i=[];return t.ctrlKey&&!this.sink.isModifierActive?.("ctrl")&&i.push("ControlLeft"),t.altKey&&!this.sink.isModifierActive?.("alt")&&i.push("AltLeft"),t.metaKey&&!this.sink.isModifierActive?.("super")&&i.push("MetaLeft"),t.shiftKey&&!this.sink.isModifierActive?.("shift")&&i.push("ShiftLeft"),i.push(e),i}emitInsertedText(t){if(t){if(t.length===1){if(this.sink.hasNonShiftModifier()){let e=Rt(t);if(e!==null){this.sink.sendKey(!0,e),this.sink.sendKey(!1,e),this.sink.consumeOneshot();return}}if(this.sink.isShiftModifierActive()&&/^[a-z]$/.test(t)){this.sink.sendText(t.toUpperCase()),this.sink.consumeOneshot();return}}this.sink.sendText(t),this.sink.consumeOneshot()}}flushCompositionDelta(t){let e=t.replace(/\u200B/g,""),{backspaces:i,insert:s}=Ht(this.composedText,e);if(this.composedText=e,!(i===0&&!s)){for(let o=0;o<i;o++)this.sink.sendShortcut(["Backspace"]);s?this.emitInsertedText(s):i>0&&this.sink.consumeOneshot()}}flushValue(t){let e=0;for(;e<w.length&&t[e]==="\u200B";)e++;let i=t.slice(e).replace(/\u200B/g,""),s=w.length-e;if(s>0&&i.length===0){if(this.pendingDeleteWord){this.pendingDeleteWord=!1,this.sink.sendShortcut(["ControlLeft","Backspace"]),this.sink.consumeOneshot();return}let o=Math.min(2,s);for(let n=0;n<o;n++)this.sink.sendShortcut(["Backspace"]);this.sink.consumeOneshot();return}this.pendingDeleteWord=!1,i.length!==0&&this.emitInsertedText(i)}};var H=class extends EventTarget{src;token;wantedOutput;canvas;ctx=null;autoReconnect;socket=null;decoder=null;config=null;waitingForKey=!0;state="idle";destroyed=!1;reconnectTimer=null;reconnectDelay=500;reconnectAttempt=0;hasFrameThisConnection=!1;connectStartedAt=0;pingTimer=null;statsTimer=null;resizeTimer=null;wakeSentinel=null;outputs=[];activeOutput="";cursorName="default";inputKind="none";lastWsUrl="";sessionState={viewers:1,activeViewers:1,sizeLocked:!1,isController:!0};desiredViewport=null;currentQualityPreset="auto";adaptiveState={...L};prevDroppedTotal=0;lastSentViewportKey="";pings=new Map;pingId=0;roundTrip=null;lastServerActivityAt=0;lastKeyframeAt=-1/0;decoderPreferenceIndex=0;decoderGeneration=0;chunksSinceConfig=0;framesSinceConfig=0;firstChunkAt=0;decoderMode="hw";sentAt=new Map;lastServerMs=null;lastDecodeMs=null;stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:performance.now()};totals={frames:0,dropped:0,keys:0,bytes:0,connectedAt:0};gaps={last:0,max:0,sum:0,count:0};history={fps:[],rate:[],latency:[]};onVisibility=()=>{typeof document>"u"||(document.hidden?(this.sendRelease(),this.setPaused(!0)):(this.setPaused(!1),this.socket?.readyState===WebSocket.OPEN?(this.requestKeyframe(),this.acquireWakeLock()):this.state==="disconnected"&&this.connect()))};onOnline=()=>{!this.destroyed&&this.state==="disconnected"&&(this.reconnectDelay=500,this.connect())};constructor(t={}){super(),this.src=t.src??"",this.token=t.token??"",this.wantedOutput=t.output??"",this.autoReconnect=t.autoReconnect??!0,this.canvas=t.canvas??null,this.canvas&&(this.ctx=this.canvas.getContext("2d",{alpha:!1})),typeof document<"u"&&document.addEventListener("visibilitychange",this.onVisibility),typeof window<"u"&&window.addEventListener("online",this.onOnline)}addEventListener(t,e,i){super.addEventListener(t,e,i)}emit(t,e){this.dispatchEvent(new CustomEvent(t,{detail:e}))}setState(t,e,i){this.state=t,this.emit("state",{state:t,reason:e,...i}),t!=="live"&&this.emitStats(null)}getState(){return this.state}getConfig(){return this.config}getOutputs(){return{activeOutput:this.activeOutput,outputs:this.outputs}}getInputKind(){return this.inputKind}getSession(){return{...this.sessionState}}attachCanvas(t){this.canvas=t,this.ctx=t.getContext("2d",{alpha:!1}),this.config&&(this.canvas.width=this.config.width,this.canvas.height=this.config.height)}configureSource(t){let e=t.src!==void 0?t.src:this.src,i=t.token!==void 0?t.token:this.token,s=t.output!==void 0?t.output:this.wantedOutput,o=e!==this.src||i!==this.token;this.src=e,this.token=i,s!==this.wantedOutput&&(this.wantedOutput=s,!o&&s&&this.socket?.readyState===WebSocket.OPEN&&this.selectOutput(s)),o&&this.socket&&(this.reconnectDelay=500,this.connect())}async fetchInfo(){let{infoUrl:t}=O(this.src,this.token),e={};this.token.trim()&&(e.Authorization=`Bearer ${this.token.trim()}`);let i=await fetch(t,{headers:e,cache:"no-store"});if(!i.ok)throw new Error(`HTTP ${i.status}`);return await i.json()}connect(){if(this.destroyed)return;if(typeof VideoDecoder>"u"){let s=typeof window<"u"&&!window.isSecureContext?"insecure-context":"no-webcodecs";this.setState("unsupported",s);return}this.closeSocketOnly(),this.reconnectTimer!==null&&(clearTimeout(this.reconnectTimer),this.reconnectTimer=null);let t=O(this.src,this.token);this.lastWsUrl=t.wsUrl,this.hasFrameThisConnection=!1,this.connectStartedAt=performance.now(),this.setState("connecting",void 0,{attempt:this.reconnectAttempt});let e=!1,i=new WebSocket(t.wsUrl,t.wsProtocols);i.binaryType="arraybuffer",this.socket=i,i.onopen=()=>{this.socket===i&&(e=!0,this.reconnectDelay=500,this.reconnectAttempt=0,this.lastServerActivityAt=performance.now(),this.lastKeyframeAt=-1/0,this.decoderPreferenceIndex=0,this.lastSentViewportKey="",this.adaptiveState={...L},this.prevDroppedTotal=0,this.totals={frames:0,dropped:0,keys:0,bytes:0,connectedAt:performance.now()},this.stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:performance.now()},this.startTimers(),this.setState("live"),this.acquireWakeLock(),this.wantedOutput&&this.sendControl({type:"output",name:this.wantedOutput}),this.desiredViewport&&this.flushViewportControl(),typeof document<"u"&&document.hidden&&this.setPaused(!0))},i.onmessage=s=>{this.socket===i&&(this.lastServerActivityAt=performance.now(),typeof s.data=="string"?this.onTextMessage(s.data):s.data instanceof ArrayBuffer&&this.onBinaryMessage(s.data))},i.onclose=()=>{this.socket===i&&(this.socket=null,this.stopTimers(),this.roundTrip=null,this.pings.clear(),this.config=null,this.decoder&&this.decoder.state!=="closed"&&this.decoder.close(),this.decoder=null,this.releaseWakeLock(),!this.destroyed&&(e?this.enterDisconnected():this.diagnoseFailure()))}}reconnect(){this.reconnectDelay=500,this.connect()}disconnect(){this.reconnectTimer!==null&&(clearTimeout(this.reconnectTimer),this.reconnectTimer=null),this.reconnectAttempt=0,this.hasFrameThisConnection=!1,this.closeSocketOnly(),this.releaseWakeLock(),this.setState("idle")}destroy(){this.destroyed=!0,this.disconnect(),this.resizeTimer!==null&&clearTimeout(this.resizeTimer),typeof document<"u"&&document.removeEventListener("visibilitychange",this.onVisibility),typeof window<"u"&&window.removeEventListener("online",this.onOnline)}async diagnoseFailure(){try{let t=await this.fetchInfo();if(t.authRequired&&!t.authenticated){this.setState("auth_required");return}}catch{}this.destroyed||this.enterDisconnected()}enterDisconnected(){if(this.hasFrameThisConnection=!1,!this.autoReconnect||this.destroyed){this.setState("disconnected");return}let t=this.reconnectDelay;this.reconnectDelay=Math.min(5e3,Math.round(this.reconnectDelay*1.6)),this.reconnectAttempt++,this.setState("disconnected",void 0,{attempt:this.reconnectAttempt,retryInMs:t}),this.reconnectTimer!==null&&clearTimeout(this.reconnectTimer),this.reconnectTimer=setTimeout(()=>{this.reconnectTimer=null,this.connect()},t)}closeSocketOnly(){if(this.stopTimers(),this.socket){let t=this.socket;this.socket=null,t.onopen=null,t.onmessage=null,t.onclose=null,(t.readyState===WebSocket.OPEN||t.readyState===WebSocket.CONNECTING)&&t.close()}}startTimers(){this.stopTimers(),this.pingTimer=setInterval(()=>{if(!this.socket||this.socket.readyState!==WebSocket.OPEN)return;let t=performance.now();if(this.lastServerActivityAt>0&&t-this.lastServerActivityAt>5e3){this.socket.close();return}if(this.config&&this.chunksSinceConfig>=1&&this.framesSinceConfig===0&&this.firstChunkAt>0&&t-this.firstChunkAt>1500&&(console.warn("proscenium-remote decoder stall detected; falling back to software/compat config"),this.decoderPreferenceIndex++,this.configureDecoder(this.config),this.requestKeyframe(!0)),this.pingId=this.pingId+1>>>0,this.pings.set(this.pingId,t),this.pings.size>10){let e=this.pings.keys().next().value;e!==void 0&&this.pings.delete(e)}this.sendBinary(Z(this.pingId))},1e3),this.statsTimer=setInterval(()=>{if(!this.socket||this.socket.readyState!==WebSocket.OPEN||!this.config)return;let t=performance.now(),e=Math.max(.001,(t-this.stats.since)/1e3),i=Math.round(this.stats.frames/e),s=this.stats.bytes*8/e/1e6;this.stats.served&&(this.lastServerMs=this.stats.serverMs/this.stats.served),this.stats.decoded&&(this.lastDecodeMs=this.stats.decodeMs/this.stats.decoded);let o=this.roundTrip===null?null:this.roundTrip/2,n=[this.lastServerMs,o,this.lastDecodeMs].filter(c=>c!==null),a=n.length?n.reduce((c,p)=>c+p,0):null;a!==null&&this.history.latency.push(a),this.history.fps.push(i),this.history.rate.push(s);for(let c of Object.values(this.history))for(;c.length>60;)c.shift();let l=this.gaps.count?this.gaps.sum/this.gaps.count:null,d=this.gaps.max;this.gaps.max=0,this.gaps.sum=0,this.gaps.count=0;let u=this.decoder?.state==="configured"?this.decoder.decodeQueueSize:0,h=Math.max(0,this.totals.dropped-this.prevDroppedTotal);if(this.prevDroppedTotal=this.totals.dropped,this.currentQualityPreset==="auto"&&this.desiredViewport){let c=st(this.adaptiveState,{roundTripMs:this.roundTrip,queueSize:u,droppedDelta:h,dtSeconds:e}),p=A(this.desiredViewport.bitrate,this.adaptiveState.scale),f=A(this.desiredViewport.bitrate,c.scale);this.adaptiveState=c,f!==p&&this.sendControl({type:"quality",maxWidth:this.desiredViewport.maxWidth,maxHeight:this.desiredViewport.maxHeight,fps:this.desiredViewport.fps,bitrate:f})}this.emitStats({state:this.state,wsUrl:this.lastWsUrl,config:this.config,session:{...this.sessionState},adaptiveScale:this.currentQualityPreset==="auto"?this.adaptiveState.scale:1,fps:i,mbps:s,serverMs:this.lastServerMs,decodeMs:this.lastDecodeMs,roundTripMs:this.roundTrip,latencyMs:a,gapAvgMs:l,gapMaxMs:d,queueSize:u,decoderMode:this.decoderMode,cursor:this.cursorName,totals:{frames:this.totals.frames,dropped:this.totals.dropped,keys:this.totals.keys,bytes:this.totals.bytes,uptimeSeconds:this.totals.connectedAt?(t-this.totals.connectedAt)/1e3:0},history:{fps:[...this.history.fps],rate:[...this.history.rate],latency:[...this.history.latency]}}),this.stats={frames:0,bytes:0,decodeMs:0,decoded:0,serverMs:0,served:0,since:t}},1e3)}stopTimers(){this.pingTimer!==null&&(clearInterval(this.pingTimer),this.pingTimer=null),this.statsTimer!==null&&(clearInterval(this.statsTimer),this.statsTimer=null)}emitStats(t){if(t){this.emit("stats",t);return}this.emit("stats",{state:this.state,wsUrl:this.lastWsUrl,config:this.config,session:{...this.sessionState},adaptiveScale:this.currentQualityPreset==="auto"?this.adaptiveState.scale:1,fps:0,mbps:0,serverMs:this.lastServerMs,decodeMs:this.lastDecodeMs,roundTripMs:this.roundTrip,latencyMs:null,gapAvgMs:null,gapMaxMs:0,queueSize:0,decoderMode:this.decoderMode,cursor:this.cursorName,totals:{frames:this.totals.frames,dropped:this.totals.dropped,keys:this.totals.keys,bytes:this.totals.bytes,uptimeSeconds:0},history:{fps:[...this.history.fps],rate:[...this.history.rate],latency:[...this.history.latency]}})}async acquireWakeLock(){if(!(this.wakeSentinel||typeof navigator>"u"))try{let t=navigator.wakeLock;t&&(this.wakeSentinel=await t.request("screen"))}catch{}}async releaseWakeLock(){let t=this.wakeSentinel;if(this.wakeSentinel=null,t)try{await t.release()}catch{}}onFrameDecoded=t=>{this.framesSinceConfig++;let e=this.sentAt.get(t.timestamp);e!==void 0&&(this.stats.decodeMs+=performance.now()-e,this.stats.decoded++,this.sentAt.delete(t.timestamp)),this.ctx&&this.ctx.drawImage(t,0,0),t.close(),this.stats.frames++,this.totals.frames++;let i=performance.now();if(this.hasFrameThisConnection||(this.hasFrameThisConnection=!0,this.emit("ready",{config:this.config,elapsedMs:this.connectStartedAt>0?Math.max(0,Math.round(i-this.connectStartedAt)):0})),this.gaps.last){let s=i-this.gaps.last;s<1e3&&(this.gaps.max=Math.max(this.gaps.max,s),this.gaps.sum+=s,this.gaps.count++)}this.gaps.last=i};configureDecoder(t){this.config=t,this.chunksSinceConfig=0,this.framesSinceConfig=0,this.firstChunkAt=0;let e=++this.decoderGeneration;if(this.decoder&&this.decoder.state!=="closed")try{this.decoder.close()}catch{}let s=typeof navigator<"u"&&/Android/i.test(navigator.userAgent)?[{codec:t.codec,codedWidth:t.width,codedHeight:t.height},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,hardwareAcceleration:"prefer-software"},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,optimizeForLatency:!0}]:[{codec:t.codec,codedWidth:t.width,codedHeight:t.height,optimizeForLatency:!0},{codec:t.codec,codedWidth:t.width,codedHeight:t.height},{codec:t.codec,codedWidth:t.width,codedHeight:t.height,hardwareAcceleration:"prefer-software"}],o=s[this.decoderPreferenceIndex%s.length];this.decoderMode=o.hardwareAcceleration==="prefer-software"?"sw":"hw";let n=new VideoDecoder({output:this.onFrameDecoded,error:a=>{console.warn("proscenium-remote decoder:",a),!(e!==this.decoderGeneration||this.destroyed)&&(this.decoderPreferenceIndex=(this.decoderPreferenceIndex+1)%s.length,setTimeout(()=>{e===this.decoderGeneration&&!this.destroyed&&this.config&&(this.configureDecoder(this.config),this.requestKeyframe(!0))},400))}});try{n.configure(o)}catch(a){console.warn("proscenium-remote decoder.configure:",a),this.decoderPreferenceIndex=(this.decoderPreferenceIndex+1)%s.length;let l=s[this.decoderPreferenceIndex];this.decoderMode=l.hardwareAcceleration==="prefer-software"?"sw":"hw",n.configure(l)}this.decoder=n,this.canvas&&(this.canvas.width!==t.width||this.canvas.height!==t.height)&&(this.canvas.width=t.width,this.canvas.height=t.height),this.waitingForKey=!0,this.emit("config",t)}onBinaryMessage(t){let e=J(t);if(e&&(this.stats.bytes+=t.byteLength,this.totals.bytes+=t.byteLength,e.serverMs>0&&(this.stats.serverMs+=e.serverMs,this.stats.served++),e.key&&this.totals.keys++,!(!this.decoder||this.decoder.state!=="configured"))){if(this.waitingForKey&&!e.key){this.totals.dropped++;return}if(!e.key&&this.decoder.decodeQueueSize>6){this.totals.dropped++,this.requestKeyframe(!1);return}if(this.waitingForKey=!1,this.chunksSinceConfig===0&&(this.firstChunkAt=performance.now()),this.chunksSinceConfig++,this.sentAt.set(e.timestampUs,performance.now()),this.sentAt.size>120){let i=this.sentAt.keys().next().value;i!==void 0&&this.sentAt.delete(i)}try{this.decoder.decode(new EncodedVideoChunk({type:e.key?"key":"delta",timestamp:e.timestampUs,data:e.payload}))}catch(i){console.warn("proscenium-remote decode:",i),this.requestKeyframe(!1)}}}onTextMessage(t){let e;try{e=JSON.parse(t)}catch{return}if(e.type==="config")this.configureDecoder(e);else if(e.type==="session")this.sessionState={viewers:e.viewers,activeViewers:e.activeViewers,sizeLocked:!!e.sizeLocked,isController:!!e.isController},this.emit("session",{...this.sessionState});else if(e.type==="outputs")this.outputs=e.outputs,this.activeOutput=e.activeOutput,this.emit("outputs",{activeOutput:e.activeOutput,outputs:e.outputs});else if(e.type==="cursor")this.cursorName=e.name,this.emit("cursor",{name:e.name});else if(e.type==="input"){let i=e.kind==="text"||e.kind==="terminal"?e.kind:"none";this.inputKind=i,this.emit("input",{kind:i})}else if(e.type==="touch")this.emit("touch",{kind:e.kind});else if(e.type==="clipboard")this.emit("clipboard",{text:e.text});else if(e.type==="pong"&&this.pings.has(e.id)){let i=performance.now()-this.pings.get(e.id);this.pings.delete(e.id),this.roundTrip=this.roundTrip===null?i:this.roundTrip*.7+i*.3}}sendBinary(t){this.socket?.readyState===WebSocket.OPEN&&this.socket.send(t)}sendControl(t){this.socket?.readyState===WebSocket.OPEN&&this.socket.send(JSON.stringify(t))}sendMotion=(t,e)=>this.sendBinary(W(t,e));sendButton=(t,e)=>this.sendBinary(X(t,e));sendScroll=(t,e,i,s=0)=>this.sendBinary($(t,e,i,s));sendTouch=(t,e,i,s,o=0)=>this.sendBinary(_(t,e,i,s,o));sendKey=(t,e)=>this.sendBinary(G(t,e));sendSwipe=(t,e,i=0,s=0)=>this.sendBinary(F(7,t,e,[i,s]));sendPinch=(t,e,i=1,s=0,o=0,n=0)=>this.sendBinary(F(8,t,e,[i,s,o,n]));sendRelease=()=>this.sendBinary(Q());requestKeyframe(t=!1){let e=performance.now();this.waitingForKey=!0,!(!t&&e-this.lastKeyframeAt<1500)&&(this.lastKeyframeAt=e,this.sendBinary(j()))}sendText(t){t&&this.sendControl({type:"text",text:t})}sendShortcut(t){let e=t.map(i=>m[i]).filter(i=>typeof i=="number");for(let i of e)this.sendKey(!0,i);for(let i=e.length-1;i>=0;i--)this.sendKey(!1,e[i])}selectOutput(t){this.wantedOutput=t,this.sendControl({type:"output",name:t})}sendClipboard(t){this.sendControl({type:"clipboard",text:t})}setPaused(t){this.sendControl({type:"pause",paused:t})}setSizeLocked(t){this.sendControl({type:"lockSize",locked:t})}setViewport(t){let e=typeof navigator<"u"?navigator.connection:void 0,i=e?{effectiveType:e.effectiveType,saveData:e.saveData,downlinkMbps:e.downlink}:void 0;t.quality!==this.currentQualityPreset&&(this.currentQualityPreset=t.quality,this.adaptiveState={...L}),this.desiredViewport=it({...t,net:i}),this.resizeTimer!==null&&(clearTimeout(this.resizeTimer),this.resizeTimer=null),t.immediate?this.flushViewportControl():this.resizeTimer=setTimeout(()=>{this.resizeTimer=null,this.flushViewportControl()},120)}flushViewportControl(){let t=this.desiredViewport;if(!t||this.socket?.readyState!==WebSocket.OPEN)return;let e=this.currentQualityPreset==="auto"?A(t.bitrate,this.adaptiveState.scale):t.bitrate,i=`${t.width??""}x${t.height??""}@${t.scale??""}|${t.maxWidth}x${t.maxHeight}@${t.fps}:${e}`;i!==this.lastSentViewportKey&&(this.lastSentViewportKey=i,t.width&&t.height?this.sendControl({type:"viewport",...t,bitrate:e}):this.sendControl({type:"quality",maxWidth:t.maxWidth,maxHeight:t.maxHeight,fps:t.fps,bitrate:e}))}};var Bt=`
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
  opacity: 0;
  filter: none;
  transition:
    opacity 320ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 360ms ease;
}
.viewport.canvas-visible canvas {
  opacity: 1;
}
.viewport.canvas-stale canvas {
  filter: brightness(0.76) saturate(0.68);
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
  transition:
    transform 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease,
    border-color 0.28s ease,
    box-shadow 0.32s ease;
}
.bar[data-conn="connecting"] {
  border-color: rgba(122, 162, 255, 0.34);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 0 1px rgba(122, 162, 255, 0.12);
}
.bar[data-conn="syncing"] {
  border-color: rgba(94, 200, 255, 0.4);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 16px rgba(94, 200, 255, 0.16);
}
.bar[data-conn="reconnecting"] {
  border-color: rgba(255, 134, 96, 0.44);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.44), 0 0 16px rgba(255, 110, 110, 0.18);
}
.bar[data-conn="connected"] {
  border-color: rgba(76, 217, 149, 0.56);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.42), 0 0 22px rgba(76, 217, 149, 0.26);
}
.root.mobile .bar {
  gap: 4px;
  padding: 4px 6px 4px 8px;
}
.bar.dragging {
  transition: none;
  cursor: grabbing;
}
.bar.collapsed [data-hide-collapsed] {
  display: none;
}
.bar.collapsed:not(.status-active) .status {
  max-width: 0;
  opacity: 0;
}
.bar.collapsed:not(.status-active) .status-hit {
  gap: 0;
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
  transition: background 0.14s ease, gap 0.22s ease;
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
  transition: background 0.35s ease, box-shadow 0.35s ease, opacity 0.35s ease;
}
.dot.live {
  background: #4cd995;
  box-shadow: 0 0 8px rgba(76, 217, 149, 0.72);
}
.dot.connecting {
  background: #7aa2ff;
  box-shadow: 0 0 8px rgba(122, 162, 255, 0.7);
  animation: dot-breathe 2s ease-in-out infinite;
}
.dot.syncing {
  background: #5ec8ff;
  box-shadow: 0 0 8px rgba(94, 200, 255, 0.75);
  animation: dot-breathe 1.35s ease-in-out infinite;
}
.dot.reconnecting, .dot.disconnected {
  background: #ff8c5a;
  box-shadow: 0 0 8px rgba(255, 128, 92, 0.7);
  animation: dot-breathe 2.2s ease-in-out infinite;
}
.dot.down, .dot.auth_required, .dot.unsupported {
  background: #ff6e6e;
  box-shadow: 0 0 8px rgba(255, 110, 110, 0.6);
}
.dot.idle {
  background: #8d94a5;
}
@keyframes dot-breathe {
  0%, 100% { opacity: 0.52; }
  50% { opacity: 1; }
}
.status {
  color: #aeb5c5;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  opacity: 1;
  font-variant-numeric: tabular-nums;
  transition:
    max-width 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease,
    color 260ms ease;
}
.bar[data-conn="connected"] .status { color: #8af0be; }
.bar[data-conn="connecting"] .status { color: #c7d7ff; }
.bar[data-conn="syncing"] .status { color: #b5e7ff; }
.bar[data-conn="reconnecting"] .status { color: #ffc1a6; }
.root.compact .status { max-width: 128px; font-size: 11px; }
button.retry-chip {
  appearance: none;
  border: 1px solid rgba(255, 152, 108, 0.32);
  border-radius: 999px;
  margin: 0 2px;
  padding: 3px 9px;
  background: rgba(255, 140, 90, 0.14);
  color: #ffd3be;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex: none;
  transition: background 0.15s ease, border-color 0.15s ease;
}
button.retry-chip:hover {
  background: rgba(255, 140, 90, 0.26);
  border-color: rgba(255, 152, 108, 0.55);
}
button.retry-chip.hidden {
  display: none;
}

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
.hud-tab[data-conn="connecting"] .hud-tab-pill,
.hud-tab[data-conn="syncing"] .hud-tab-pill {
  background: #7aa2ff;
  animation: dot-breathe 2s ease-in-out infinite;
}
.hud-tab[data-conn="reconnecting"] .hud-tab-pill {
  background: #ff8c5a;
  animation: dot-breathe 2.2s ease-in-out infinite;
}
.hud-tab[data-conn="connected"] .hud-tab-pill {
  background: #4cd995;
  opacity: 0.9;
}

/* Subtle Siri / Apple Intelligence style outer-edge perimeter glow */
.edge-glow {
  position: absolute;
  inset: 0;
  z-index: 11;
  pointer-events: none;
  overflow: hidden;
  opacity: 0;
  transition: opacity 560ms cubic-bezier(0.22, 1, 0.36, 1);
  --edge-speed: 4.4s;
}
.edge-glow.visible {
  opacity: 1;
}
.edge-glow[data-phase="syncing"] {
  --edge-speed: 2.6s;
}
.edge-glow[data-phase="reconnecting"] {
  --edge-speed: 5.6s;
}
.edge-glow[data-phase="connected"] {
  --edge-speed: 3.4s;
}
.edge-tone {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 420ms ease;
}
.edge-glow[data-tone="cool"] .edge-tone.tone-cool,
.edge-glow[data-tone="warm"] .edge-tone.tone-warm,
.edge-glow[data-tone="emerald"] .edge-tone.tone-emerald {
  opacity: 1;
}
.edge-bloom-wrap {
  position: absolute;
  inset: -4px;
  filter: blur(18px);
  opacity: 0.72;
}
.edge-bloom,
.edge-rim {
  position: absolute;
  inset: 0;
  overflow: hidden;
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
}
.edge-bloom {
  padding: 10px;
}
.edge-rim {
  padding: 2px;
  opacity: 0.88;
}
.edge-bloom::before,
.edge-rim::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 155vmax;
  height: 155vmax;
  transform: translate(-50%, -50%) rotate(0deg);
  will-change: transform;
  animation: edge-orbit var(--edge-speed, 4.4s) linear infinite;
}
.edge-glow:not(.visible) .edge-bloom::before,
.edge-glow:not(.visible) .edge-rim::before {
  animation-play-state: paused;
}
.tone-cool .edge-bloom::before,
.tone-cool .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(84, 126, 255, 0.18) 0deg,
    #5e8bff 65deg,
    #9d8cff 135deg,
    #56d6ff 210deg,
    rgba(84, 126, 255, 0.22) 285deg,
    #6b96ff 335deg,
    rgba(84, 126, 255, 0.18) 360deg
  );
}
.tone-warm .edge-bloom::before,
.tone-warm .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(255, 130, 86, 0.12) 0deg,
    #ff995c 80deg,
    #ff6969 175deg,
    rgba(255, 130, 86, 0.15) 265deg,
    #ffb476 325deg,
    rgba(255, 130, 86, 0.12) 360deg
  );
}
.tone-emerald .edge-bloom::before,
.tone-emerald .edge-rim::before {
  background: conic-gradient(
    from 0deg,
    rgba(76, 217, 149, 0.26) 0deg,
    #4cd995 90deg,
    #5eead4 180deg,
    #7ef0b8 270deg,
    rgba(76, 217, 149, 0.26) 360deg
  );
}
@keyframes edge-orbit {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  canvas,
  .edge-glow,
  .edge-tone,
  .edge-bloom::before,
  .edge-rim::before,
  .dot,
  .hud-tab-pill {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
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
`,Kt={66:"Baseline",77:"Main",88:"Extended",100:"High"};function Ft(r){let t=/^avc1\.([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(r??"");if(!t)return r||"\u2013";let e=parseInt(t[1],16),i=parseInt(t[2],16),s=parseInt(t[3],16),o=Kt[e]||`profile ${e}`;return e===66&&i&64&&(o="Constrained Baseline"),`${r} <span class="dim">(H.264 ${o}, L${(s/10).toFixed(1)})</span>`}function Ot(r){let t=Math.floor(r%60),e=Math.floor(r/60)%60,i=Math.floor(r/3600);return i?`${i}h${String(e).padStart(2,"0")}m`:e?`${e}m${String(t).padStart(2,"0")}s`:`${t}s`}function zt(r){return r>1e9?`${(r/1e9).toFixed(2)} GB`:r>1e6?`${(r/1e6).toFixed(1)} MB`:`${Math.round(r/1e3)} KB`}function q(r,t,e,i){let s=Math.max(i,...t),o=108/60;r.innerHTML=t.map((n,a)=>{let l=Math.max(.5,n/s*12);return`<rect x="${(108-(t.length-a)*o).toFixed(1)}" y="${(12-l).toFixed(1)}" width="${(o-.35).toFixed(1)}" height="${l.toFixed(1)}" fill="${e}"/>`}).join("")}var Vt=typeof globalThis<"u"&&"HTMLElement"in globalThis?globalThis.HTMLElement:class{},B=class extends Vt{static observedAttributes=["src","token","output","quality","touch-mode","fit","toolbar","autoconnect"];client;input;mods;imeBridge;rootEl;viewportEl;stageEl;canvasEl;cursorEl;touchRingEl;touchRingTimer=null;nativeTouchDragging=!1;barEl;dotEl;statusEl;hudTabEl;menuEl;menuDotEl;menuStatusEl;foldDeckEl;foldPadEl;kbdStripEl;composeEl;composeInputEl;imeEl;statsEl;overlayEl;outputSelectEl;edgeGlowEl;retryChipEl;quality="auto";fit="match";kbdMode="direct";composeOpen=!1;barCollapsed=!1;toolbarMode="auto";hudAnchor={...at};hudRect={left:10,top:10};isDraggingHud=!1;suppressBarClickUntil=0;suppressTabClickUntil=0;suppressStripClick=!1;lastSyncedClip="";streamSize={width:0,height:0};logicalSize={width:0,height:0};zoomState={scale:1,panX:0,panY:0};postureState={posture:"desktop",segments:[],compact:!1};softKeyboardOpen=!1;wasSoftKeyboardOpen=!1;keyboardRequested=!1;hideTimer=null;resizeObserver=null;barResizeObserver=null;dragCleanup=null;kbdRepeatCleanup=null;gestureCleanup=null;installPrompt=null;prefsLoaded=!1;rendered=!1;swipeWheel=!1;smartKbd=!0;remoteCursor="default";remoteInputKind="none";pendingTouchFocus=!1;sessionState={viewers:1,activeViewers:1,sizeLocked:!1,isController:!0};connState="idle";connAttempt=0;connRetryInMs=void 0;retryDeadlineAt=0;hasRenderedFrame=!1;frameReadyThisConnection=!1;warmSession=!1;celebratingConnected=!1;celebrateTimer=null;retryCountdownTimer=null;get remote(){return this.client}connectedCallback(){this.rendered||(this.renderShadow(),this.rendered=!0),this.syncAttributes(),this.attachObservers(),this.getAttribute("autoconnect")!=="false"?this.client.connect():this.updateConnectionUI()}disconnectedCallback(){this.resizeObserver?.disconnect(),this.resizeObserver=null,this.barResizeObserver?.disconnect(),this.barResizeObserver=null,this.clearConnectionTimers(),this.dragCleanup?.(),this.dragCleanup=null,this.kbdRepeatCleanup?.(),this.kbdRepeatCleanup=null,this.gestureCleanup?.(),this.gestureCleanup=null,typeof document<"u"&&document.removeEventListener("visibilitychange",this.onVisibilityChange),typeof window<"u"&&(window.visualViewport?.removeEventListener("resize",this.onVisualViewportResize),window.visualViewport?.removeEventListener("scroll",this.onVisualViewportScroll),window.removeEventListener("keydown",this.onWindowKeyDown,{capture:!0}),window.removeEventListener("keyup",this.onWindowKeyUp),window.removeEventListener("blur",this.onWindowBlur),window.removeEventListener("focus",this.onWindowFocus),window.removeEventListener("beforeinstallprompt",this.onBeforeInstallPrompt),window.removeEventListener("appinstalled",this.onAppInstalled)),this.client?.destroy()}attributeChangedCallback(t,e,i){if(this.rendered)if(t==="src"||t==="token"||t==="output")this.client.configureSource({src:this.getAttribute("src")??"",token:this.getAttribute("token")??"",output:this.getAttribute("output")??""});else if(t==="quality")this.quality=i||"auto",this.syncViewport(!0),this.updateControlsUI();else if(t==="touch-mode"){let s=i==="direct"?"direct":"trackpad";this.input.setMode(s),this.updateControlsUI()}else t==="fit"?(this.fit=i||"match",this.input.setLocalZoomActive(this.fit==="zoom"),this.fit!=="zoom"&&(this.zoomState={scale:1,panX:0,panY:0}),this.layoutStream(),this.syncViewport(!0),this.updateControlsUI()):t==="toolbar"&&(this.toolbarMode=i||"auto",this.applyHudVisibility())}renderShadow(){let t=this.attachShadow({mode:"open"});t.innerHTML=`
      <style>${Bt}</style>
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
          <div class="edge-glow" data-phase="idle" data-tone="none" aria-hidden="true">
            <div class="edge-tone tone-cool">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
            <div class="edge-tone tone-warm">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
            <div class="edge-tone tone-emerald">
              <div class="edge-bloom-wrap"><div class="edge-bloom"></div></div>
              <div class="edge-rim"></div>
            </div>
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
            <button class="retry-chip hidden" data-act="retry" title="Reconnect now">Retry</button>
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
                <button class="pill-btn" data-act="lock-size" title="Keep output size fixed across viewers">Lock Size</button>
                <button class="pill-btn" data-act="smart-kbd">Smart Tap Kbd</button>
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
    `,this.rootEl=t.querySelector(".root"),this.viewportEl=t.querySelector(".viewport"),this.stageEl=t.querySelector(".stage"),this.canvasEl=t.querySelector("canvas"),this.cursorEl=t.querySelector(".cursor"),this.touchRingEl=t.querySelector(".touch-ring"),this.barEl=t.querySelector(".bar"),this.dotEl=t.querySelector(".dot"),this.statusEl=t.querySelector(".status"),this.hudTabEl=t.querySelector(".hud-tab"),this.menuEl=t.querySelector(".menu"),this.menuDotEl=t.querySelector(".menu-dot"),this.menuStatusEl=t.querySelector(".menu-status"),this.foldDeckEl=t.querySelector(".fold-deck"),this.foldPadEl=t.querySelector(".fold-pad"),this.kbdStripEl=t.querySelector(".kbd-strip"),this.composeEl=t.querySelector(".kbd-compose"),this.composeInputEl=t.querySelector(".kbd-compose-input"),this.imeEl=t.querySelector(".kbd-ime"),this.statsEl=t.querySelector(".stats"),this.overlayEl=t.querySelector(".overlay"),this.outputSelectEl=t.querySelector("select.field"),this.edgeGlowEl=t.querySelector(".edge-glow"),this.retryChipEl=t.querySelector(".retry-chip"),this.client=new H({canvas:this.canvasEl}),this.mods=new I((e,i)=>this.client.sendKey(e,i),e=>this.syncModifierButtons(e)),this.imeBridge=new R({sendText:e=>this.client.sendText(e),sendKey:(e,i)=>this.client.sendKey(e,i),sendShortcut:e=>this.client.sendShortcut(e),hasNonShiftModifier:()=>this.mods.hasNonShiftActive(),isShiftModifierActive:()=>this.mods.isShiftActive(),isModifierActive:e=>this.mods.isActive(e),consumeOneshot:()=>this.mods.consumeOneshot()}),this.input=new P({transport:{sendMotion:this.client.sendMotion,sendButton:this.client.sendButton,sendScroll:this.client.sendScroll,sendTouch:this.client.sendTouch,sendKey:this.client.sendKey,sendSwipe:this.client.sendSwipe,sendPinch:this.client.sendPinch,sendRelease:this.client.sendRelease,onVirtualCursor:(e,i,s)=>this.drawVirtualCursor(e,i,s),onHaptic:e=>{try{navigator.vibrate?.(e==="longpress"?18:8)}catch{}this.input.getMode()==="trackpad"&&(this.cursorEl.classList.add("clicked"),setTimeout(()=>this.cursorEl.classList.remove("clicked"),110))},onTouchFeedback:(e,i,s)=>this.drawTouchFeedback(e,i,s),onLocalZoom:(e,i,s)=>{this.zoomState.scale=Math.min(4,Math.max(1,this.zoomState.scale*e)),this.zoomState.scale<=1.01?this.zoomState={scale:1,panX:0,panY:0}:(this.zoomState.panX+=i,this.zoomState.panY+=s),this.layoutStream()},onThreeFingerTap:()=>{let e=!(this.keyboardRequested||this.softKeyboardOpen);this.pendingTouchFocus=e,this.toggleSoftKeyboard(e)},onTouchTap:(e,i,s)=>{mt({enabled:this.smartKbd,keyboardAlreadyOpen:this.keyboardRequested||this.softKeyboardOpen,inputKind:this.remoteInputKind,cursor:this.remoteCursor,tapCount:s.tapCount})&&(this.pendingTouchFocus=!0,this.toggleSoftKeyboard(!0))}},getRect:()=>this.canvasEl.getBoundingClientRect(),getStreamSize:()=>this.streamSize,getLogicalSize:()=>this.logicalSize,mode:"direct"}),this.wireCanvasEvents(),this.wireFoldDeck(),this.wireMenuAndBar(),this.wireKeyboardAndIME(),this.wireClientEvents()}syncAttributes(){if(!this.prefsLoaded){this.prefsLoaded=!0;let s=ut();s.quality&&(this.quality=s.quality),s.fit&&(this.fit=s.fit),s.touchMode&&this.input.setMode(s.touchMode),typeof s.swipeWheel=="boolean"&&(this.swipeWheel=s.swipeWheel,this.input.setSwipeWheelMode(this.swipeWheel)),s.kbdMode&&(this.kbdMode=s.kbdMode),typeof s.smartKbd=="boolean"&&(this.smartKbd=s.smartKbd),s.hud&&(this.hudAnchor={...s.hud})}let t=this.getAttribute("quality");t&&(this.quality=t);let e=this.getAttribute("fit");e&&(this.fit=e);let i=this.getAttribute("touch-mode");(i==="trackpad"||i==="direct")&&this.input.setMode(i),this.input.setLocalZoomActive(this.fit==="zoom"),this.client.configureSource({src:this.getAttribute("src")??"",token:this.getAttribute("token")??"",output:this.getAttribute("output")??""}),this.toolbarMode=this.getAttribute("toolbar")||"auto",this.applyHudVisibility(),this.updateControlsUI(),this.positionHud()}savePrefs(){pt({quality:this.quality,fit:this.fit,touchMode:this.input.getMode(),swipeWheel:this.swipeWheel,kbdMode:this.kbdMode,smartKbd:this.smartKbd,hud:this.hudAnchor})}attachObservers(){typeof ResizeObserver<"u"&&(this.resizeObserver=new ResizeObserver(()=>this.onContainerResize()),this.resizeObserver.observe(this),this.barResizeObserver=new ResizeObserver(()=>{this.isDraggingHud||(this.positionHud(),this.positionMenu())}),this.barResizeObserver.observe(this.barEl)),typeof document<"u"&&document.addEventListener("visibilitychange",this.onVisibilityChange),typeof window<"u"&&(window.visualViewport?.addEventListener("resize",this.onVisualViewportResize),window.visualViewport?.addEventListener("scroll",this.onVisualViewportScroll),window.addEventListener("keydown",this.onWindowKeyDown,{capture:!0}),window.addEventListener("keyup",this.onWindowKeyUp),window.addEventListener("blur",this.onWindowBlur),window.addEventListener("focus",this.onWindowFocus),window.addEventListener("beforeinstallprompt",this.onBeforeInstallPrompt),window.addEventListener("appinstalled",this.onAppInstalled)),this.onContainerResize(),this.showBar()}isCoarsePointer(){return typeof matchMedia<"u"&&matchMedia("(pointer: coarse)").matches}onContainerResize(){let t=this.getBoundingClientRect(),e=this.isCoarsePointer(),i=window.viewport?.segments,s=tt({width:t.width||window.innerWidth,height:t.height||window.innerHeight,dpr:window.devicePixelRatio||1,coarsePointer:e,segments:i});this.postureState=et(s,"auto");let o=e||this.postureState.posture!=="desktop";if(this.rootEl.classList.toggle("mobile",o),this.rootEl.classList.toggle("compact",this.postureState.compact),this.rootEl.classList.toggle("fold-tabletop",this.postureState.posture==="fold-tabletop"),o&&!this.barCollapsed&&(this.barCollapsed=!0,this.barEl.classList.add("collapsed"),this.updateControlsUI()),this.postureState.posture==="fold-tabletop"&&this.postureState.foldSplitY){let n=Math.max(180,this.postureState.foldSplitY-t.top);this.foldDeckEl.style.height=`${Math.max(150,(t.height||window.innerHeight)-n)}px`}else this.foldDeckEl.style.height="";this.layoutStream(),this.positionHud(),this.positionMenu(),this.softKeyboardOpen||this.syncViewport(!1)}onVisualViewportResize=()=>{this.updateVisualViewport(!0)};onVisualViewportScroll=()=>{this.updateVisualViewport(!1)};updateVisualViewport(t){let e=window.visualViewport;if(!e)return;let i=ft({innerHeight:window.innerHeight,vvHeight:e.height,vvOffsetTop:e.offsetTop,wasSoftKeyboardOpen:this.wasSoftKeyboardOpen,keyboardRequested:this.keyboardRequested,isResize:t});this.wasSoftKeyboardOpen=i.softKeyboardOpen,this.softKeyboardOpen=i.softKeyboardOpen,i.dismissedByUser&&(this.keyboardRequested=!1,this.composeOpen=!1,this.composeEl.classList.remove("open"),this.imeEl.blur(),this.composeInputEl.blur(),this.mods.clearAll(),this.updateControlsUI());let s=this.keyboardRequested||this.softKeyboardOpen;if(this.kbdStripEl.classList.toggle("open",s),s){this.kbdStripEl.style.bottom=`${i.stripBottom}px`;let o=this.kbdStripEl.offsetHeight||46,n=Math.max(180,Math.floor(e.height-o));this.rootEl.style.height=`${n}px`}else this.kbdStripEl.style.height="",this.kbdStripEl.style.bottom="0px",this.rootEl.style.height="";this.layoutStream(),this.positionHud(),this.positionMenu(),this.syncViewport(!0)}syncViewport(t){let e=this.viewportEl.getBoundingClientRect();!e.width||!e.height||this.client.setViewport({width:e.width,height:e.height,dpr:window.devicePixelRatio||1,quality:this.quality,fit:this.fit,posture:this.postureState.posture,immediate:t})}layoutStream(){if(!this.streamSize.width||!this.streamSize.height)return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||1,i=t.height||this.clientHeight||1,s=Math.min(e/this.streamSize.width,i/this.streamSize.height),o=Math.floor(this.streamSize.width*s),n=Math.floor(this.streamSize.height*s);this.canvasEl.style.width=`${o}px`,this.canvasEl.style.height=`${n}px`,this.stageEl.style.width=`${o}px`,this.stageEl.style.height=`${n}px`,this.fit==="zoom"&&this.zoomState.scale>1?this.stageEl.style.transform=`translate3d(${this.zoomState.panX}px, ${this.zoomState.panY}px, 0) scale(${this.zoomState.scale})`:this.stageEl.style.transform="";let a=this.input.getVirtualCursor();this.drawVirtualCursor(a.x,a.y,this.input.getMode()==="trackpad")}drawVirtualCursor(t,e,i){let s=i&&this.client.getState()==="live";if(this.cursorEl.classList.toggle("shown",s),!s)return;let o=this.stageEl.clientWidth||1,n=this.stageEl.clientHeight||1;this.cursorEl.style.left=`${(t*o).toFixed(1)}px`,this.cursorEl.style.top=`${(e*n).toFixed(1)}px`}drawTouchFeedback(t,e,i){let s=this.stageEl.clientWidth||1,o=this.stageEl.clientHeight||1;if(this.touchRingEl.style.left=`${(e*s).toFixed(1)}px`,this.touchRingEl.style.top=`${(i*o).toFixed(1)}px`,t==="drag-end"){this.touchRingEl.classList.remove("drag");return}if(t==="drag-start"||t==="drag-move"){this.touchRingEl.classList.remove("tap"),this.touchRingEl.classList.add("drag");return}this.touchRingTimer!==null&&clearTimeout(this.touchRingTimer),this.touchRingEl.classList.remove("drag","tap"),this.touchRingEl.offsetWidth,this.touchRingEl.classList.add("tap"),this.touchRingTimer=setTimeout(()=>{this.touchRingEl.classList.remove("tap"),this.touchRingTimer=null},250)}showBar(){this.applyHudVisibility(),this.hideTimer!==null&&(clearTimeout(this.hideTimer),this.hideTimer=null)}applyHudVisibility(){if(this.toolbarMode==="hidden"){this.barEl.style.display="none",this.hudTabEl.classList.remove("shown"),this.menuEl.classList.remove("open");return}this.barEl.style.display="";let t=this.hudAnchor.hidden;this.barEl.classList.toggle("hidden",t),this.hudTabEl.classList.toggle("shown",t),t&&this.menuEl.classList.remove("open"),this.positionHud()}setHudHidden(t){this.hudAnchor={...this.hudAnchor,hidden:t},this.applyHudVisibility(),this.savePrefs(),this.focusInputTarget()}toggleHudHidden(){this.toolbarMode!=="hidden"&&this.setHudHidden(!this.hudAnchor.hidden)}positionHud(){if(this.isDraggingHud)return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||(typeof window<"u"?window.innerWidth:0),i=t.height||this.clientHeight||(typeof window<"u"?window.innerHeight:0);if(e<=0||i<=0)return;let s=this.barEl.offsetWidth||120,o=this.barEl.offsetHeight||38,n=U(this.hudAnchor,s,o,e,i,10);this.hudRect=n,this.barEl.style.setProperty("--hud-x",`${n.left}px`),this.barEl.style.setProperty("--hud-y",`${n.top}px`);let a=this.hudAnchor.edge,l=Math.min(1,Math.max(0,this.hudAnchor.ratio)),d=a==="left"||a==="right",u=d?22:56,h=d?56:22,c=12,p=a==="left"?0:a==="right"?Math.max(0,e-u):Math.round(c+l*Math.max(0,e-u-2*c)),f=a==="top"?0:a==="bottom"?Math.max(0,i-h):Math.round(c+l*Math.max(0,i-h-2*c));this.hudTabEl.dataset.edge=a,this.hudTabEl.style.setProperty("--tab-x",`${p}px`),this.hudTabEl.style.setProperty("--tab-y",`${f}px`)}positionMenu(){if(!this.menuEl.classList.contains("open"))return;let t=this.viewportEl.getBoundingClientRect(),e=t.width||this.clientWidth||(typeof window<"u"?window.innerWidth:0),i=t.height||this.clientHeight||(typeof window<"u"?window.innerHeight:0);if(e<=0||i<=0)return;let s=this.barEl.offsetWidth||120,o=this.barEl.offsetHeight||38,n=this.menuEl.offsetWidth||300,a=this.menuEl.offsetHeight||320,l=ct({left:this.hudRect.left,top:this.hudRect.top,width:s,height:o},n,a,e,i,8,10);this.menuEl.style.setProperty("--menu-x",`${l.left}px`),this.menuEl.style.setProperty("--menu-y",`${l.top}px`)}focusCanvas(){if(!this.overlayEl.classList.contains("open"))try{this.canvasEl.focus({preventScroll:!0})}catch{this.canvasEl.focus()}}resetImeBuffer(t=w){this.imeEl.value!==t&&(this.imeEl.value=t);try{let e=t.length;this.imeEl.setSelectionRange(e,e)}catch{}}focusIme(){if(!this.overlayEl.classList.contains("open")){this.resetImeBuffer(w);try{this.imeEl.focus({preventScroll:!0})}catch{this.imeEl.focus()}this.resetImeBuffer(w)}}focusInputTarget(t=!1){this.overlayEl.classList.contains("open")||(this.keyboardRequested||!this.isCoarsePointer()&&this.kbdMode==="ime"||t?this.focusIme():this.focusCanvas())}wireCanvasEvents(){this.canvasEl.addEventListener("pointerdown",a=>{a.pointerType!=="touch"&&this.focusInputTarget();try{this.canvasEl.setPointerCapture(a.pointerId)}catch{}a.preventDefault(),this.menuEl.classList.contains("open")&&this.menuEl.classList.remove("open"),this.input.handlePointerDown({pointerId:a.pointerId,pointerType:a.pointerType,button:a.button,clientX:a.clientX,clientY:a.clientY,now:a.timeStamp||performance.now()})}),this.canvasEl.addEventListener("pointermove",a=>{if(this.input.handlePointerMove({pointerId:a.pointerId,pointerType:a.pointerType,clientX:a.clientX,clientY:a.clientY,now:a.timeStamp||performance.now()}),a.pointerType==="touch"&&this.nativeTouchDragging){let l=this.input.getVirtualCursor();this.drawTouchFeedback("drag-move",l.x,l.y)}});let t=a=>{if(a.preventDefault(),this.input.handlePointerUp({pointerId:a.pointerId,pointerType:a.pointerType,button:a.button,clientX:a.clientX,clientY:a.clientY,cancelled:a.type==="pointercancel",now:a.timeStamp||performance.now()}),a.pointerType==="touch"&&this.nativeTouchDragging){this.nativeTouchDragging=!1;let l=this.input.getVirtualCursor();this.drawTouchFeedback("drag-end",l.x,l.y)}};this.canvasEl.addEventListener("pointerup",t),this.canvasEl.addEventListener("pointercancel",t),this.canvasEl.addEventListener("touchend",()=>{this.pendingTouchFocus&&(this.pendingTouchFocus=!1,this.keyboardRequested&&(this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme()))},{passive:!0}),this.canvasEl.addEventListener("contextmenu",a=>a.preventDefault()),this.canvasEl.addEventListener("auxclick",a=>a.preventDefault()),this.canvasEl.addEventListener("wheel",a=>{a.preventDefault();let l=a;this.input.handleWheel({deltaX:l.deltaX,deltaY:l.deltaY,deltaMode:l.deltaMode,ctrlKey:l.ctrlKey,wheelDeltaX:l.wheelDeltaX,wheelDeltaY:l.wheelDeltaY})},{passive:!1});let e=this.ownerDocument,i=0,s=a=>{let l=a;a.preventDefault(),i=0,this.input.handleSafariGesture("start",l.scale??1,l.rotation??i)},o=a=>{let l=a;a.preventDefault(),this.input.handleSafariGesture("change",l.scale??1,l.rotation??i),i=l.rotation??i},n=a=>{let l=a;a.preventDefault(),this.input.handleSafariGesture("end",l.scale??1,l.rotation??i)};e.addEventListener("gesturestart",s),e.addEventListener("gesturechange",o),e.addEventListener("gestureend",n),this.gestureCleanup=()=>{e.removeEventListener("gesturestart",s),e.removeEventListener("gesturechange",o),e.removeEventListener("gestureend",n)}}wireFoldDeck(){this.foldPadEl.addEventListener("pointerdown",e=>{try{this.foldPadEl.setPointerCapture(e.pointerId)}catch{}e.preventDefault(),this.input.handlePointerDown({pointerId:e.pointerId,pointerType:"touch",button:e.button,clientX:e.clientX,clientY:e.clientY,now:e.timeStamp||performance.now(),forceTrackpad:!0})}),this.foldPadEl.addEventListener("pointermove",e=>{this.input.handlePointerMove({pointerId:e.pointerId,pointerType:"touch",clientX:e.clientX,clientY:e.clientY,now:e.timeStamp||performance.now(),forceTrackpad:!0})});let t=e=>{e.preventDefault(),this.input.handlePointerUp({pointerId:e.pointerId,pointerType:"touch",button:e.button,clientX:e.clientX,clientY:e.clientY,cancelled:e.type==="pointercancel",now:e.timeStamp||performance.now(),forceTrackpad:!0})};this.foldPadEl.addEventListener("pointerup",t),this.foldPadEl.addEventListener("pointercancel",t),this.foldPadEl.addEventListener("touchend",()=>{this.pendingTouchFocus&&(this.pendingTouchFocus=!1,this.keyboardRequested&&(this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme()))},{passive:!0}),this.foldDeckEl.querySelectorAll("button[data-btn]").forEach(e=>{let i=Number(e.dataset.btn),s=b[i];if(!s)return;e.addEventListener("pointerdown",n=>{n.preventDefault(),this.client.sendButton(!0,s)});let o=n=>{n.preventDefault(),this.client.sendButton(!1,s)};e.addEventListener("pointerup",o),e.addEventListener("pointercancel",o)})}wireMenuAndBar(){this.barEl.addEventListener("pointerdown",t=>{if(t.button===2)return;let e=t.pointerId,i=t.clientX,s=t.clientY,o=this.hudRect.left,n=this.hudRect.top,a=!1,l=c=>{if(window.removeEventListener("pointermove",d),window.removeEventListener("pointerup",u),window.removeEventListener("pointercancel",h),this.dragCleanup=null,!a)return;this.isDraggingHud=!1,this.barEl.classList.remove("dragging");let p=this.viewportEl.getBoundingClientRect(),f=p.width||window.innerWidth,g=p.height||window.innerHeight,x=this.barEl.offsetWidth||120,T=this.barEl.offsetHeight||38;if(!c){let S=dt(this.hudRect.left,this.hudRect.top,x,T,f,g,10);this.hudAnchor={edge:S.edge,ratio:S.ratio,hidden:!1},this.savePrefs()}this.positionHud(),this.suppressBarClickUntil=performance.now()+80,this.focusInputTarget()},d=c=>{if(c.pointerId!==e)return;let p=c.clientX-i,f=c.clientY-s;if(!a){if(Math.hypot(p,f)<=6)return;a=!0,this.isDraggingHud=!0,this.barEl.classList.add("dragging"),this.menuEl.classList.remove("open")}let g=this.viewportEl.getBoundingClientRect(),x=g.width||window.innerWidth,T=g.height||window.innerHeight,S=this.barEl.offsetWidth||120,D=this.barEl.offsetHeight||38,K=N(o+p,n+f,S,D,x,T,10);this.hudRect=K,this.barEl.style.setProperty("--hud-x",`${K.left}px`),this.barEl.style.setProperty("--hud-y",`${K.top}px`)},u=c=>{c.pointerId===e&&l(!1)},h=c=>{c.pointerId===e&&l(!0)};this.dragCleanup?.(),window.addEventListener("pointermove",d),window.addEventListener("pointerup",u),window.addEventListener("pointercancel",h),this.dragCleanup=()=>l(!0)}),this.hudTabEl.addEventListener("pointerdown",t=>{if(t.button===2)return;t.preventDefault();let e=t.pointerId,i=t.clientX,s=t.clientY,o=this.hudAnchor.ratio,n=!1,a=h=>{window.removeEventListener("pointermove",l),window.removeEventListener("pointerup",d),window.removeEventListener("pointercancel",u),this.dragCleanup=null,this.hudTabEl.classList.remove("dragging"),n&&(h||this.savePrefs(),this.suppressTabClickUntil=performance.now()+80,this.focusInputTarget())},l=h=>{if(h.pointerId!==e)return;let c=h.clientX-i,p=h.clientY-s;if(!n){if(Math.hypot(c,p)<=6)return;n=!0,this.hudTabEl.classList.add("dragging")}let f=this.viewportEl.getBoundingClientRect(),g=f.width||window.innerWidth,x=f.height||window.innerHeight,T=this.hudAnchor.edge==="left"||this.hudAnchor.edge==="right",S=T?Math.max(1,x-56-24):Math.max(1,g-56-24),D=T?p:c;this.hudAnchor={...this.hudAnchor,ratio:Math.min(1,Math.max(0,o+D/S))},this.positionHud()},d=h=>{h.pointerId===e&&a(!1)},u=h=>{h.pointerId===e&&a(!0)};this.dragCleanup?.(),window.addEventListener("pointermove",l),window.addEventListener("pointerup",d),window.addEventListener("pointercancel",u),this.dragCleanup=()=>a(!0)}),this.hudTabEl.addEventListener("click",()=>{performance.now()<this.suppressTabClickUntil||this.setHudHidden(!1)}),this.barEl.addEventListener("click",t=>{if(performance.now()<this.suppressBarClickUntil)return;let e=t.target.closest("button[data-act]");if(!e)return;let i=e.dataset.act;if(i==="kbd"){this.toggleSoftKeyboard();return}else if(i==="retry"){this.client.reconnect();return}else if(i==="collapse")this.barCollapsed=!this.barCollapsed,this.barEl.classList.toggle("collapsed",this.barCollapsed),this.updateControlsUI(),this.positionHud(),this.positionMenu(),this.focusInputTarget();else if(i==="menu"){let s=!this.menuEl.classList.contains("open");this.menuEl.classList.toggle("open",s),this.showBar(),s?this.positionMenu():this.focusInputTarget()}else i==="hide"&&this.setHudHidden(!0)}),this.menuEl.addEventListener("click",async t=>{let e=t.target.closest(".seg button");if(e){let o=e.parentElement?.dataset.group,n=e.dataset.val??"";o==="fit"?(this.fit=n,this.input.setLocalZoomActive(this.fit==="zoom"),this.fit!=="zoom"&&(this.zoomState={scale:1,panX:0,panY:0}),this.layoutStream(),this.syncViewport(!0)):o==="touch"?this.input.setMode(n):o==="quality"?(this.quality=n,this.syncViewport(!0)):o==="kbd-mode"&&(this.kbdMode=n==="ime"?"ime":"direct"),this.updateControlsUI(),this.savePrefs(),this.focusInputTarget(this.kbdMode==="ime"&&!this.isCoarsePointer());return}let i=t.target.closest("button[data-act]");if(!i)return;let s=i.dataset.act;if(s==="close-menu")this.menuEl.classList.remove("open"),this.focusInputTarget();else if(s==="hide")this.setHudHidden(!0);else if(s==="stats")this.statsEl.classList.toggle("open"),this.menuEl.classList.remove("open"),this.updateControlsUI(),this.focusInputTarget();else if(s==="swipe-wheel")this.swipeWheel=!this.swipeWheel,this.input.setSwipeWheelMode(this.swipeWheel),this.updateControlsUI(),this.savePrefs(),this.focusInputTarget();else if(s==="smart-kbd")this.smartKbd=!this.smartKbd,this.updateControlsUI(),this.savePrefs(),this.focusInputTarget();else if(s==="lock-size")this.client.setSizeLocked(!this.sessionState.sizeLocked),this.focusInputTarget();else if(s==="full"){if(this.menuEl.classList.remove("open"),document.fullscreenElement)await document.exitFullscreen();else{await this.requestFullscreen();try{await navigator.keyboard?.lock()}catch{}}this.updateControlsUI(),this.focusInputTarget()}else if(s==="paste")await this.pasteClipboard(!1),this.menuEl.classList.remove("open"),this.focusInputTarget();else if(s==="install"){let o=this.installPrompt;if(o){this.menuEl.classList.remove("open");try{await o.prompt(),(await o.userChoice).outcome==="accepted"&&(this.installPrompt=null)}catch{}this.updateControlsUI()}this.focusInputTarget()}}),this.outputSelectEl.addEventListener("change",()=>{this.outputSelectEl.value&&this.client.selectOutput(this.outputSelectEl.value),this.focusInputTarget()}),this.statsEl.querySelector(".close").addEventListener("click",()=>{this.statsEl.classList.remove("open"),this.updateControlsUI(),this.focusInputTarget()})}async pasteClipboard(t){try{let e=await navigator.clipboard.readText();if(!e)return;t?(this.client.sendText(e),this.mods.consumeOneshot()):this.client.sendClipboard(e)}catch{}}toggleSoftKeyboard(t){let e=t??!this.keyboardRequested;this.keyboardRequested=e,this.kbdStripEl.classList.toggle("open",e||this.softKeyboardOpen),e?this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme():(this.composeOpen=!1,this.composeEl.classList.remove("open"),this.imeEl.blur(),this.composeInputEl.blur(),this.mods.clearAll(),this.focusInputTarget()),this.updateControlsUI(),this.updateVisualViewport(!1)}sendComposeText(){let t=this.composeInputEl.value;t&&this.client.sendText(t),this.client.sendShortcut(["Enter"]),this.mods.consumeOneshot(),this.composeInputEl.value="",this.composeInputEl.focus({preventScroll:!0})}wireKeyboardAndIME(){this.imeEl.value=this.imeBridge.initialValue(),this.imeEl.addEventListener("focus",()=>{this.imeBridge.isComposing()||this.resetImeBuffer(w)}),this.imeEl.addEventListener("compositionstart",()=>{this.imeBridge.onCompositionStart()}),this.imeEl.addEventListener("compositionupdate",()=>{this.imeBridge.onCompositionUpdate(this.imeEl.value)}),this.imeEl.addEventListener("compositionend",()=>{let i=this.imeBridge.onCompositionEnd(this.imeEl.value);this.resetImeBuffer(i)}),this.composeInputEl.addEventListener("keydown",i=>{i.key==="Enter"&&!i.shiftKey&&!i.isComposing?(i.preventDefault(),this.sendComposeText()):i.key==="Escape"&&(i.preventDefault(),this.composeOpen=!1,this.composeEl.classList.remove("open"),this.updateControlsUI(),this.updateVisualViewport(!1),this.focusIme())}),this.imeEl.addEventListener("beforeinput",i=>{let s=this.imeBridge.onBeforeInput(i.inputType,i.data);s.handled&&(i.preventDefault(),s.nextValue!==void 0&&this.resetImeBuffer(s.nextValue))}),this.imeEl.addEventListener("input",()=>{let i=this.imeBridge.onInput(this.imeEl.value);i!==null&&this.resetImeBuffer(i)}),this.imeEl.addEventListener("keydown",i=>{this.imeBridge.onKeyDown(i).handled&&i.preventDefault()}),this.imeEl.addEventListener("paste",i=>{let s=i.clipboardData?.getData("text");s&&(i.preventDefault(),this.client.sendText(s),this.mods.consumeOneshot(),this.resetImeBuffer(w))});let t=i=>{i.dataset.k&&(this.client.sendShortcut([i.dataset.k]),this.mods.consumeOneshot())},e=()=>{this.kbdRepeatCleanup?.(),this.kbdRepeatCleanup=null};this.kbdStripEl.addEventListener("mousedown",i=>{i.target.closest("button")&&i.preventDefault()}),this.kbdStripEl.addEventListener("pointerdown",i=>{let s=i.target.closest("button");if(!s||(i.preventDefault(),s.dataset.repeat!=="true"||!s.dataset.k))return;e(),this.suppressStripClick=!0,t(s);let o=null,n=setTimeout(()=>{o=setInterval(()=>t(s),55)},380),a=()=>{clearTimeout(n),o!==null&&clearInterval(o),s.removeEventListener("pointerup",a),s.removeEventListener("pointercancel",a),s.removeEventListener("pointerleave",a),window.removeEventListener("blur",a),this.kbdRepeatCleanup===a&&(this.kbdRepeatCleanup=null)};s.addEventListener("pointerup",a),s.addEventListener("pointercancel",a),s.addEventListener("pointerleave",a),window.addEventListener("blur",a),this.kbdRepeatCleanup=a}),this.kbdStripEl.addEventListener("click",async i=>{let s=i.target.closest("button");if(s){if(this.suppressStripClick&&s.dataset.repeat==="true"){this.suppressStripClick=!1,this.keyboardRequested&&(this.composeOpen&&this.shadowRoot?.activeElement!==this.composeInputEl?this.composeInputEl.focus({preventScroll:!0}):!this.composeOpen&&this.shadowRoot?.activeElement!==this.imeEl&&this.focusIme());return}if(this.suppressStripClick=!1,s.dataset.mod)this.mods.cycle(s.dataset.mod);else if(s.dataset.combo)this.client.sendShortcut(s.dataset.combo.split("+")),this.mods.consumeOneshot();else if(s.dataset.k)t(s);else if(s.dataset.act==="kbd-compose"){this.composeOpen=!this.composeOpen,this.composeEl.classList.toggle("open",this.composeOpen),this.updateControlsUI(),this.updateVisualViewport(!1),this.composeOpen?this.composeInputEl.focus({preventScroll:!0}):this.focusIme();return}else if(s.dataset.act==="kbd-compose-send"){this.sendComposeText();return}else if(s.dataset.act==="kbd-paste")await this.pasteClipboard(!0);else if(s.dataset.act==="kbd-done"){this.toggleSoftKeyboard(!1);return}this.keyboardRequested&&(this.composeOpen&&this.shadowRoot?.activeElement!==this.composeInputEl?this.composeInputEl.focus({preventScroll:!0}):!this.composeOpen&&this.shadowRoot?.activeElement!==this.imeEl&&this.focusIme())}})}handleGlobalShortcut(t){if(t.ctrlKey&&t.shiftKey&&t.altKey){if(t.code==="KeyS")return t.preventDefault(),t.stopImmediatePropagation(),this.statsEl.classList.toggle("open"),this.updateControlsUI(),!0;if(t.code==="KeyH")return t.preventDefault(),t.stopImmediatePropagation(),this.toggleHudHidden(),!0;if(t.code==="KeyV")return t.preventDefault(),t.stopImmediatePropagation(),this.pasteClipboard(!0),!0;if(t.code==="KeyK")return t.preventDefault(),t.stopImmediatePropagation(),this.kbdMode=this.kbdMode==="ime"?"direct":"ime",this.updateControlsUI(),this.savePrefs(),this.focusInputTarget(this.kbdMode==="ime"&&!this.isCoarsePointer()),!0}return(t.code==="Escape"||t.key==="Escape")&&this.menuEl.classList.contains("open")?(t.preventDefault(),t.stopImmediatePropagation(),this.menuEl.classList.remove("open"),this.focusInputTarget(),!0):!1}resolveKeyCode(t){return t.code&&m[t.code]?t.code:t.key&&m[t.key]?t.key:t.code}onWindowKeyDown=t=>{if(this.handleGlobalShortcut(t)||this.overlayEl.classList.contains("open")||t.isComposing||t.keyCode===229)return;let e=t.composedPath();if(e.includes(this.imeEl)||e.some(n=>n instanceof HTMLInputElement||n instanceof HTMLTextAreaElement||n instanceof HTMLSelectElement||n instanceof HTMLElement&&n.isContentEditable))return;let i=document.activeElement;if(!(i===this||i===document.body||i===document.documentElement||e.includes(this.canvasEl)))return;let o=this.resolveKeyCode(t);this.input.handleKeyEvent(o,!0,t.repeat)&&t.preventDefault()};onWindowKeyUp=t=>{if(t.composedPath().includes(this.imeEl))return;let i=this.resolveKeyCode(t);this.input.handleKeyEvent(i,!1,!1)&&t.preventDefault()};onWindowBlur=()=>{this.kbdRepeatCleanup?.(),this.mods.clearAll(),this.input.releaseAll()};onVisibilityChange=()=>{typeof document<"u"&&document.hidden&&(this.kbdRepeatCleanup?.(),this.mods.clearAll(),this.input.releaseAll())};onWindowFocus=async()=>{try{let t=navigator.permissions;if(!t||(await t.query({name:"clipboard-read"})).state!=="granted")return;let i=await navigator.clipboard.readText();i&&i!==this.lastSyncedClip&&(this.lastSyncedClip=i,this.client.sendClipboard(i))}catch{}};syncModifierButtons(t){this.kbdStripEl.querySelectorAll("button[data-mod]").forEach(e=>{e.dataset.latch=t[e.dataset.mod]??"off"})}updateControlsUI(){this.barEl.querySelector('button[data-act="kbd"]').setAttribute("aria-pressed",String(this.keyboardRequested||this.kbdMode==="ime"));let e=this.kbdStripEl.querySelector('button[data-act="kbd-compose"]');e&&e.setAttribute("aria-pressed",String(this.composeOpen)),this.menuEl.querySelectorAll(".seg").forEach(d=>{let u=d.dataset.group,h=u==="fit"?this.fit:u==="touch"?this.input.getMode():u==="kbd-mode"?this.kbdMode:this.quality;d.querySelectorAll("button").forEach(c=>{c.setAttribute("aria-selected",String(c.dataset.val===h))})});let i=this.menuEl.querySelector('button[data-act="swipe-wheel"]');i&&i.setAttribute("aria-pressed",String(this.swipeWheel));let s=this.menuEl.querySelector('button[data-act="smart-kbd"]');s&&s.setAttribute("aria-pressed",String(this.smartKbd));let o=this.menuEl.querySelector('button[data-act="lock-size"]');o&&o.setAttribute("aria-pressed",String(this.sessionState.sizeLocked));let n=this.menuEl.querySelector('button[data-act="stats"]');n&&n.setAttribute("aria-pressed",String(this.statsEl.classList.contains("open")));let a=this.menuEl.querySelector('button[data-act="full"]');if(a){let d=typeof document<"u"&&!!document.fullscreenElement;a.setAttribute("aria-pressed",String(d))}let l=this.menuEl.querySelector('button[data-act="install"]');l&&(l.style.display=this.installPrompt?"":"none")}onBeforeInstallPrompt=t=>{t.preventDefault(),this.installPrompt=t,this.updateControlsUI()};onAppInstalled=()=>{this.installPrompt=null,this.updateControlsUI()};clearConnectionTimers(){this.celebrateTimer!==null&&(clearTimeout(this.celebrateTimer),this.celebrateTimer=null),this.retryCountdownTimer!==null&&(clearInterval(this.retryCountdownTimer),this.retryCountdownTimer=null)}startRetryCountdown(t){if(this.retryCountdownTimer!==null&&(clearInterval(this.retryCountdownTimer),this.retryCountdownTimer=null),!t||t<=0){this.retryDeadlineAt=0;return}this.retryDeadlineAt=performance.now()+t,this.retryCountdownTimer=setInterval(()=>{let e=Math.max(0,this.retryDeadlineAt-performance.now());this.connRetryInMs=e,this.updateConnectionUI(),e<=0&&this.retryCountdownTimer!==null&&(clearInterval(this.retryCountdownTimer),this.retryCountdownTimer=null)},250)}setStatusText(t,e){this.statusEl.textContent=t,this.menuStatusEl.textContent=t,e&&(this.dotEl.className=`dot ${e}`,this.menuDotEl.className=`dot menu-dot ${e}`)}updateConnectionUI(){let t=gt({state:this.connState,hasRenderedFrame:this.hasRenderedFrame,frameReadyThisConnection:this.frameReadyThisConnection,celebratingConnected:this.celebratingConnected,warmSession:this.warmSession,attempt:this.connAttempt,retryInMs:this.connRetryInMs});this.viewportEl.classList.toggle("canvas-visible",t.canvasVisible),this.viewportEl.classList.toggle("canvas-stale",t.canvasStale),this.edgeGlowEl.dataset.phase=t.phase,t.edgeGlow!=="none"&&(this.edgeGlowEl.dataset.tone=t.edgeGlow),this.edgeGlowEl.classList.toggle("visible",t.edgeVisible);let e=t.phase==="connecting"||t.phase==="syncing"||t.phase==="reconnecting"||t.phase==="connected";this.barEl.dataset.conn=t.phase,this.barEl.classList.toggle("status-active",e),this.hudTabEl.dataset.conn=t.phase,this.retryChipEl.classList.toggle("hidden",!t.showRetry),t.phase!=="live"?this.setStatusText(t.hudText,t.dotState):(this.dotEl.className=`dot ${t.dotState}`,this.menuDotEl.className=`dot menu-dot ${t.dotState}`)}wireClientEvents(){this.client.addEventListener("state",t=>{let{state:e,reason:i,attempt:s,retryInMs:o}=t.detail;if(this.connState=e,this.connAttempt=s??0,this.connRetryInMs=o,this.celebrateTimer!==null&&(clearTimeout(this.celebrateTimer),this.celebrateTimer=null),this.celebratingConnected=!1,e==="connecting")this.frameReadyThisConnection=!1,this.startRetryCountdown(void 0),this.overlayEl.classList.remove("open");else if(e==="live")this.startRetryCountdown(void 0),this.overlayEl.classList.remove("open"),this.menuEl.classList.remove("open"),this.updateControlsUI(),this.showBar(),this.isCoarsePointer()||this.focusInputTarget();else if(e==="disconnected")this.frameReadyThisConnection=!1,this.startRetryCountdown(o),this.showBar();else if(e==="idle")this.frameReadyThisConnection=!1,this.startRetryCountdown(void 0);else if(e==="auth_required")this.frameReadyThisConnection=!1,this.startRetryCountdown(void 0),this.showAuthPrompt();else if(e==="unsupported"){this.frameReadyThisConnection=!1,this.startRetryCountdown(void 0);let n=typeof location<"u"?`https://${location.hostname}:${location.port||443}/`:"";this.overlayEl.innerHTML=`<div class="card"><h2>${i==="insecure-context"?"Open the secure address":"Unsupported Browser"}</h2><p>${i==="insecure-context"?`WebCodecs requires HTTPS on remote hosts. Open <a href="${n}">${n}</a> and accept the certificate.`:"This browser does not support WebCodecs VideoDecoder (H.264)."}</p></div>`,this.overlayEl.classList.add("open")}this.updateConnectionUI(),this.drawVirtualCursor(this.input.getVirtualCursor().x,this.input.getVirtualCursor().y,this.input.getMode()==="trackpad")}),this.client.addEventListener("ready",()=>{this.hasRenderedFrame=!0,this.frameReadyThisConnection=!0,this.celebratingConnected=!0,this.updateConnectionUI(),this.celebrateTimer!==null&&clearTimeout(this.celebrateTimer),this.celebrateTimer=setTimeout(()=>{this.celebrateTimer=null,this.celebratingConnected=!1,this.warmSession=!0,this.barCollapsed=!0,this.barEl.classList.add("collapsed"),this.updateControlsUI(),this.updateConnectionUI()},720)}),this.client.addEventListener("config",t=>{let e=t.detail;this.streamSize={width:e.width,height:e.height},this.logicalSize={width:e.logicalWidth??e.width,height:e.logicalHeight??e.height},this.layoutStream()}),this.client.addEventListener("session",t=>{this.sessionState=t.detail,this.updateControlsUI()}),this.client.addEventListener("outputs",t=>{this.updateOutputsDropdown(t.detail.outputs,t.detail.activeOutput)}),this.client.addEventListener("cursor",t=>{this.remoteCursor=t.detail.name,this.canvasEl.style.cursor=t.detail.name}),this.client.addEventListener("input",t=>{this.remoteInputKind=t.detail.kind}),this.client.addEventListener("touch",t=>{if(t.detail.kind==="drag-start"){this.nativeTouchDragging=!0;try{navigator.vibrate?.(18)}catch{}let e=this.input.getVirtualCursor();this.drawTouchFeedback("drag-start",e.x,e.y)}else if(t.detail.kind==="drag-end"){this.nativeTouchDragging=!1;let e=this.input.getVirtualCursor();this.drawTouchFeedback("drag-end",e.x,e.y)}}),this.client.addEventListener("clipboard",async t=>{try{document.hasFocus()&&await navigator.clipboard.writeText(t.detail.text)}catch{}}),this.client.addEventListener("stats",t=>this.renderStats(t.detail))}showAuthPrompt(){this.overlayEl.innerHTML=`
      <div class="card">
        <h2>Authentication Required</h2>
        <p>Enter the Proscenium remote access token for this compositor session.</p>
        <form>
          <input type="password" placeholder="Access token" autocomplete="off" required />
          <button class="primary" type="submit">Connect</button>
        </form>
      </div>
    `,this.overlayEl.classList.add("open");let t=this.overlayEl.querySelector("form"),e=this.overlayEl.querySelector("input");setTimeout(()=>e.focus(),20),t.addEventListener("submit",i=>{i.preventDefault();let s=e.value.trim();s&&(this.setAttribute("token",s),this.client.configureSource({token:s}),this.client.connect())})}updateOutputsDropdown(t,e){let i=this.menuEl.querySelector('[data-row="outputs"]');i.style.display=t.length>0?"flex":"none",this.outputSelectEl.replaceChildren(...t.map(s=>{let o=document.createElement("option");return o.value=s.name,o.textContent=`${s.name} (${s.width}\xD7${s.height} @ ${s.scale}x)`,o.selected=s.name===e,o}))}renderStats(t){let e=d=>this.statsEl.querySelector(`[data-s="${d}"]`),i=d=>d===null?"\u2013":`${d<10?d.toFixed(1):Math.round(d)} ms`;if(t.state==="live"&&t.config&&this.frameReadyThisConnection&&!this.celebratingConnected){let d=t.config,u=t.latencyMs!==null?` \xB7 ~${Math.round(t.latencyMs)} ms`:"";this.setStatusText(`${d.logicalWidth??d.width}\xD7${d.logicalHeight??d.height} \xB7 ${t.fps} fps${u}`)}let s=[t.state];t.session.viewers>1&&s.push(`${t.session.viewers} viewers${t.session.isController?" \xB7 control":""}`),t.session.sizeLocked&&s.push("size locked");let o=t.totals.uptimeSeconds?` <span class="dim">\xB7 ${Ot(t.totals.uptimeSeconds)}</span>`:"";if(e("session").innerHTML=`${s.join(' <span class="dim">\xB7</span> ')}${o}`,t.config){let d=t.config,h=/vaapi|nvenc|v4l2m2m|qsv|vulkan|videotoolbox/.test(d.encoder)?d.zeroCopy?"hw \xB7 zero-copy":"hw":"sw";e("encoder").innerHTML=`${d.encoder} <span class="dim">(${h})</span>`,e("codec").innerHTML=Ft(d.codec);let c=this.canvasEl.getBoundingClientRect(),p=window.devicePixelRatio||1;e("size").textContent=`${d.width}\xD7${d.height} / ${Math.round(c.width*p)}\xD7${Math.round(c.height*p)}@${p}x`}e("frames").textContent=`${t.totals.frames} ok / ${t.totals.dropped} drop / ${t.totals.keys} key (${zt(t.totals.bytes)})`,e("fps").textContent=`${t.fps} fps`,e("interval").textContent=t.gapAvgMs===null?"\u2013 (still)":`avg ${t.gapAvgMs.toFixed(1)} ms \xB7 max ${Math.round(t.gapMaxMs)} ms`;let n=t.config?.bitrate?` / ${(t.config.bitrate/1e3).toFixed(1)}`:"",a=t.adaptiveScale<.99?` (${Math.round(t.adaptiveScale*100)}%)`:"";e("rate").textContent=`${t.mbps>=10?t.mbps.toFixed(0):t.mbps.toFixed(2)}${n} Mb/s${a}`,e("latency").textContent=t.latencyMs===null?"\u2013":`${Math.round(t.latencyMs)} ms`;let l=t.roundTripMs===null?null:t.roundTripMs/2;e("split").textContent=`${i(t.serverMs)} / ${i(l)} / ${i(t.decodeMs)}`,e("rtt").textContent=i(t.roundTripMs),q(this.statsEl.querySelector('[data-g="fps"]'),t.history.fps,"#3ea6ff",30),q(this.statsEl.querySelector('[data-g="rate"]'),t.history.rate,"#ff4e45",1),q(this.statsEl.querySelector('[data-g="latency"]'),t.history.latency,"#ffd23f",30)}};function Y(r="proscenium-remote"){typeof customElements<"u"&&!customElements.get(r)&&customElements.define(r,B)}typeof window<"u"&&typeof customElements<"u"&&Y();export{at as DEFAULT_HUD_ANCHOR,m as EVDEV_KEYS,v as GESTURE_PHASE,w as IME_SENTINEL,L as INITIAL_ADAPTIVE_BITRATE_STATE,y as INPUT_OP,R as ImeTextBridge,z as MODIFIER_KEYCODES,b as MOUSE_BUTTONS,I as ModifierDeck,P as PointerInputController,H as ProsceniumRemote,B as ProsceniumRemoteElement,lt as REMOTE_PREFS_STORAGE_KEY,C as TOUCH_PHASE,Rt as charToEvdevCode,N as clampHudPosition,A as computeAdaptedBitrate,ct as computeMenuPlacement,ft as computeSoftKeyboardLayout,it as computeViewportRequest,gt as deriveConnectionUiView,tt as detectPosture,Ht as diffTextDelta,X as encodeButton,F as encodeGesture,G as encodeKey,j as encodeKeyframe,W as encodeMotion,M as encodePacket,Z as encodePing,Q as encodeRelease,$ as encodeScroll,_ as encodeTouch,It as formatRetryDelay,At as isTextCursorName,ut as loadRemotePrefs,J as parseVideoFrame,wt as quantizeScale,Y as registerRemoteElement,et as resolveEffectivePosture,U as resolveHudRect,yt as resolveQualityCap,O as resolveRemoteUrls,pt as saveRemotePrefs,mt as shouldAutoOpenKeyboardOnTap,dt as snapHudToEdge,st as stepAdaptiveBitrate};
