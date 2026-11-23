/**
 * Touch tablets that report a very wide screen get everything tiny:
 *   • Chrome on Android tablets opens sites in "Desktop site" mode by default (laid out ~1280 wide);
 *   • low-density tablets (e.g. Redmi Pad 2) report ~1066 wide upright even without it.
 * On a touch screen (coarse pointer) the page is sized for a comfortable width: 800 upright, 1280
 * sideways. When the screen reports more, the base text size is raised by the same amount (e.g.
 * 1066 ÷ 800 = 1.33×): sizes in rem (text, spacing, buttons, the layout) grow with it; heights tied to
 * the screen (vh / dvh) stay right. Phones (narrower than that) and computers with a mouse are
 * untouched. Runs in <head> before the page is drawn, and again when the tablet is turned.
 */
export const DESKTOP_SITE_SCRIPT = `(function(){function f(){try{var d=document.documentElement,w=window.innerWidth,h=window.innerHeight,touch=navigator.maxTouchPoints>0&&window.matchMedia("(pointer: coarse)").matches,r=w/(w>h?1280:800);if(touch&&r>1.1){d.style.fontSize=(16*Math.min(r,3)).toFixed(2)+"px";d.setAttribute("data-tablet-scale","")}else if(d.hasAttribute("data-tablet-scale")){d.style.fontSize="";d.removeAttribute("data-tablet-scale")}}catch(e){}}f();window.addEventListener("resize",f);window.addEventListener("orientationchange",f)})()`
