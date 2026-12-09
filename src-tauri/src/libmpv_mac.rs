//! macOS : le film dessiné dans la fenêtre de Maku par libmpv, et la musique lue sans le programme mpv.
//!
//! Sous macOS, un programme ne dessine pas dans la fenêtre d'un autre : comme sous Linux (`libmpv.rs`), la
//! bibliothèque de mpv est chargée dans Maku. Elle dessine par OpenGL (son API de rendu, comme sous Linux) dans un
//! calque (`CAOpenGLLayer`) porté par une vue glissée sous la page web, dont le fond devient transparent pendant le
//! film. Une seule fenêtre, en fenêtré comme en plein écran.
//!
//! OpenGL et non Metal : la sortie Vulkan de mpv, traduite vers Metal, donnait une image violette et rayée sur une
//! carte Intel ancienne. OpenGL est le rendu que mpv emploie lui-même par défaut sous macOS.
//!
//! La bibliothèque est livrée dans l'application (`Contents/Frameworks/libmpv.dylib`, construite par
//! `scripts/fetch-libmpv-mac.mjs`) et chargée à l'exécution : absente ou inutilisable, Maku lance le programme mpv
//! comme avant. Ce que la bibliothèque reçoit et l'endroit où elle est cherchée sont dans `libmpv_mac_plan`.
//!
//! L'instance ouvre le même canal JSON que le programme mpv (`input-ipc-server`) : pause, pistes, progression et
//! épisode suivant passent par le suivi de `player.rs`, sans rien de particulier.
//!
//! Le fond de la page se retire par la clé « drawsBackground » de WKWebView, qu'Apple ne documente pas : c'est celle
//! que Tauri emploie pour ses fenêtres transparentes. Elle convient à une application distribuée hors du Mac App
//! Store.

use anyhow::{anyhow, bail, Context, Result};
use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
use objc2::{class, msg_send, sel};
use objc2_foundation::{NSRect, NSString};
use std::cell::{Cell, RefCell};
use std::ffi::{c_char, c_int, c_uint, c_void, CString};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

type Ptr = *mut c_void;
type Id = *mut AnyObject;

pub use crate::libmpv_mac_plan::modes;
use crate::libmpv_mac_plan::{allowed, candidates, drawable_size, has_video, plan, Plan};

/// Une lecture par la bibliothèque a échoué : les suivantes reprennent le programme mpv, jusqu'à la fermeture de Maku.
static FAILED: AtomicBool = AtomicBool::new(false);

/// La bibliothèque de mpv peut-elle lire dans Maku ? Sinon, le programme mpv ouvre sa fenêtre.
pub fn usable() -> bool {
    !FAILED.load(Ordering::Relaxed) && allowed(|name| std::env::var(name).ok()) && api().is_some()
}

#[repr(C)]
struct Param {
    kind: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct GlInit {
    get_proc_address: unsafe extern "C" fn(Ptr, *const c_char) -> Ptr,
    ctx: Ptr,
}

#[repr(C)]
struct Fbo {
    fbo: c_int,
    w: c_int,
    h: c_int,
    internal_format: c_int,
}

const PARAM_API_TYPE: c_int = 1;
const PARAM_OPENGL_INIT: c_int = 2;
const PARAM_OPENGL_FBO: c_int = 3;
const PARAM_FLIP_Y: c_int = 4;

/// Les fonctions de libmpv dont Maku se sert.
struct Api {
    create: unsafe extern "C" fn() -> Ptr,
    set_option_string: unsafe extern "C" fn(Ptr, *const c_char, *const c_char) -> c_int,
    initialize: unsafe extern "C" fn(Ptr) -> c_int,
    command: unsafe extern "C" fn(Ptr, *const *const c_char) -> c_int,
    terminate_destroy: unsafe extern "C" fn(Ptr),
    render_create: unsafe extern "C" fn(*mut Ptr, Ptr, *const Param) -> c_int,
    render_set_update: unsafe extern "C" fn(Ptr, Option<unsafe extern "C" fn(Ptr)>, Ptr),
    render: unsafe extern "C" fn(Ptr, *const Param) -> c_int,
    render_free: unsafe extern "C" fn(Ptr),
    _lib: libloading::Library,
}

fn api() -> Option<&'static Api> {
    static API: OnceLock<Option<Api>> = OnceLock::new();
    API.get_or_init(|| {
        let exe = std::env::current_exe().ok();
        // En développement (« tauri dev »), la bibliothèque est là où le script la construit.
        let dev = cfg!(debug_assertions).then(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("mpv-mac"));
        candidates(exe.as_deref(), dev.as_deref()).into_iter().filter(|p| p.is_file()).find_map(|path| unsafe { open_library(&path) })
    })
    .as_ref()
}

unsafe fn open_library(path: &std::path::Path) -> Option<Api> {
    let lib = libloading::Library::new(path).ok()?;
    macro_rules! sym {
        ($name:literal) => {
            *lib.get(concat!($name, "\0").as_bytes()).ok()?
        };
    }
    Some(Api {
        create: sym!("mpv_create"),
        set_option_string: sym!("mpv_set_option_string"),
        initialize: sym!("mpv_initialize"),
        command: sym!("mpv_command"),
        terminate_destroy: sym!("mpv_terminate_destroy"),
        render_create: sym!("mpv_render_context_create"),
        render_set_update: sym!("mpv_render_context_set_update_callback"),
        render: sym!("mpv_render_context_render"),
        render_free: sym!("mpv_render_context_free"),
        _lib: lib,
    })
}

#[link(name = "OpenGL", kind = "framework")]
extern "C" {
    fn CGLChoosePixelFormat(attributes: *const c_int, format: *mut Ptr, count: *mut c_int) -> c_int;
    fn CGLCreateContext(format: Ptr, share: Ptr, context: *mut Ptr) -> c_int;
    fn CGLRetainContext(context: Ptr) -> Ptr;
    fn CGLRetainPixelFormat(format: Ptr) -> Ptr;
    fn CGLGetCurrentContext() -> Ptr;
    fn CGLSetCurrentContext(context: Ptr) -> c_int;
    fn CGLLockContext(context: Ptr) -> c_int;
    fn CGLUnlockContext(context: Ptr) -> c_int;
    fn glGetIntegerv(name: c_uint, value: *mut c_int);
    fn glClearColor(red: f32, green: f32, blue: f32, alpha: f32);
    fn glClear(mask: c_uint);
    fn glFlush();
}

extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

const GL_FRAMEBUFFER_BINDING: c_uint = 0x8CA6;
const GL_COLOR_BUFFER_BIT: c_uint = 0x4000;
/// « RTLD_DEFAULT » de macOS : chercher dans tout ce que le programme a chargé.
const RTLD_DEFAULT: isize = -2;

/// Donne à mpv les fonctions d'OpenGL, par leur nom.
unsafe extern "C" fn proc_address(_ctx: Ptr, name: *const c_char) -> Ptr {
    dlsym(RTLD_DEFAULT as *mut c_void, name)
}

/// Le contexte OpenGL du calque et son format, créés une fois (pointeurs, 0 tant qu'ils n'existent pas). Le calque
/// les demande par les deux méthodes « copy… » ci-dessous : il dessine ainsi dans le contexte où mpv a préparé son
/// rendu.
static GL_FORMAT: AtomicUsize = AtomicUsize::new(0);
static GL_CONTEXT: AtomicUsize = AtomicUsize::new(0);

/// OpenGL 3.2 (profil « core »), accéléré, sur n'importe quelle carte du Mac.
const PIXEL_FORMAT: [c_int; 6] = [99, 0x3200, 73, 5, 96, 0];

unsafe fn gl_context() -> Result<Ptr> {
    let existing = GL_CONTEXT.load(Ordering::Relaxed);
    if existing != 0 {
        return Ok(existing as Ptr);
    }
    let (mut format, mut count, mut context): (Ptr, c_int, Ptr) = (std::ptr::null_mut(), 0, std::ptr::null_mut());
    if CGLChoosePixelFormat(PIXEL_FORMAT.as_ptr(), &mut format, &mut count) != 0 || format.is_null() {
        bail!("pas de format OpenGL");
    }
    if CGLCreateContext(format, std::ptr::null_mut(), &mut context) != 0 || context.is_null() {
        bail!("pas de contexte OpenGL");
    }
    GL_FORMAT.store(format as usize, Ordering::Relaxed);
    GL_CONTEXT.store(context as usize, Ordering::Relaxed);
    Ok(context)
}

/// Exécute `work` avec le contexte OpenGL de Maku courant, puis remet le précédent.
unsafe fn with_gl<T>(context: Ptr, work: impl FnOnce() -> T) -> T {
    let previous = CGLGetCurrentContext();
    CGLLockContext(context);
    CGLSetCurrentContext(context);
    let result = work();
    CGLSetCurrentContext(previous);
    CGLUnlockContext(context);
    result
}

extern "C-unwind" fn layer_pixel_format(_this: &AnyObject, _sel: Sel, _mask: u32) -> Ptr {
    unsafe { CGLRetainPixelFormat(GL_FORMAT.load(Ordering::Relaxed) as Ptr) }
}

extern "C-unwind" fn layer_context(_this: &AnyObject, _sel: Sel, _format: Ptr) -> Ptr {
    unsafe { CGLRetainContext(GL_CONTEXT.load(Ordering::Relaxed) as Ptr) }
}

/// Le calque se dessine : mpv rend l'image du film à la taille du calque, en pixels. Sans film, du noir.
extern "C-unwind" fn layer_draw(this: &AnyObject, _sel: Sel, _context: Ptr, _format: Ptr, _time: f64, _stamp: *const c_void) {
    unsafe {
        let render = SURFACE.with(|s| s.try_borrow().ok().and_then(|s| s.as_ref().map(|surface| surface.render.get()))).unwrap_or(std::ptr::null_mut());
        match api() {
            Some(api) if !render.is_null() => {
                let bounds: NSRect = msg_send![this, bounds];
                let scale: f64 = msg_send![this, contentsScale];
                let (width, height) = drawable_size(bounds.size.width, bounds.size.height, scale);
                let mut target = Fbo { fbo: 0, w: width as c_int, h: height as c_int, internal_format: 0 };
                glGetIntegerv(GL_FRAMEBUFFER_BINDING, &mut target.fbo);
                let mut flip: c_int = 1;
                let params = [
                    Param { kind: PARAM_OPENGL_FBO, data: (&mut target as *mut Fbo).cast() },
                    Param { kind: PARAM_FLIP_Y, data: (&mut flip as *mut c_int).cast() },
                    Param { kind: 0, data: std::ptr::null_mut() },
                ];
                (api.render)(render, params.as_ptr());
            }
            _ => {
                glClearColor(0.0, 0.0, 0.0, 1.0);
                glClear(GL_COLOR_BUFFER_BIT);
            }
        }
        glFlush();
    }
}

/// La classe du calque : un `CAOpenGLLayer` qui dessine dans le contexte de Maku. Enregistrée une fois.
fn layer_class() -> Option<&'static AnyClass> {
    static CLASS: OnceLock<Option<&'static AnyClass>> = OnceLock::new();
    *CLASS.get_or_init(|| {
        let mut builder = ClassBuilder::new(c"MakuVideoLayer", class!(CAOpenGLLayer))?;
        unsafe {
            builder.add_method(sel!(copyCGLPixelFormatForDisplayMask:), layer_pixel_format as extern "C-unwind" fn(_, _, _) -> _);
            builder.add_method(sel!(copyCGLContextForPixelFormat:), layer_context as extern "C-unwind" fn(_, _, _) -> _);
            builder.add_method(sel!(drawInCGLContext:pixelFormat:forLayerTime:displayTime:), layer_draw as extern "C-unwind" fn(_, _, _, _, _, _));
        }
        Some(builder.register())
    })
}

/// Pour redemander un dessin depuis le fil de mpv.
static APP: OnceLock<AppHandle> = OnceLock::new();

/// mpv a une nouvelle image : le calque est redessiné, sur le fil principal. mpv interdit d'appeler ses fonctions ici.
unsafe extern "C" fn on_update(_ctx: Ptr) {
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(|| {
            SURFACE.with(|s| {
                if let Ok(slot) = s.try_borrow() {
                    if let Some(surface) = slot.as_ref() {
                        let _: () = unsafe { msg_send![surface.layer, setNeedsDisplay] };
                    }
                }
            });
        });
    }
}

/// La vue placée sous la page, et son calque OpenGL. Elle n'existe que sur le fil principal.
struct Surface {
    view: Id,
    layer: Id,
    webview: Id,
    context: Ptr,
    /// Rendu du film en cours (`mpv_render_context`), nul entre deux films.
    render: Cell<Ptr>,
}

thread_local! {
    static SURFACE: RefCell<Option<Surface>> = const { RefCell::new(None) };
}

const NS_WINDOW_BELOW: isize = -1;
const WIDTH_AND_HEIGHT_SIZABLE: usize = 2 | 16;

impl Surface {
    /// Glisse une vue sous la page, à la taille de la fenêtre, avec un calque OpenGL. Fait une fois.
    unsafe fn install(webview: Id) -> Result<Surface> {
        let parent: Id = msg_send![webview, superview];
        if parent.is_null() {
            bail!("la page n'est pas dans la vue attendue");
        }
        let context = gl_context()?;
        let class = layer_class().context("pas de calque OpenGL")?;
        let bounds: NSRect = msg_send![parent, bounds];
        let view: Id = msg_send![class!(NSView), alloc];
        let view: Id = msg_send![view, initWithFrame: bounds];
        let layer: Id = msg_send![class, new];
        if view.is_null() || layer.is_null() {
            bail!("pas de calque OpenGL");
        }
        // Agrandi, le calque se redessine : l'image suit la fenêtre, en fenêtré comme en plein écran.
        let _: () = msg_send![layer, setNeedsDisplayOnBoundsChange: true];
        // La vue porte le calque de Maku (et non un calque créé par AppKit) : le calque d'abord, puis « wantsLayer ».
        let _: () = msg_send![view, setLayer: layer];
        let _: () = msg_send![view, setWantsLayer: true];
        let _: () = msg_send![view, setAutoresizingMask: WIDTH_AND_HEIGHT_SIZABLE];
        let _: () = msg_send![view, setHidden: true];
        let _: () = msg_send![parent, addSubview: view, positioned: NS_WINDOW_BELOW, relativeTo: webview];
        Ok(Surface { view, layer, webview, context, render: Cell::new(std::ptr::null_mut()) })
    }

    /// Met la vue à la taille de la fenêtre et le calque à la finesse de l'écran (relue : la fenêtre a pu changer
    /// d'écran), puis redemande l'image. Sans la finesse, un écran Retina montrerait un film flou.
    unsafe fn fit(&self) {
        let parent: Id = msg_send![self.view, superview];
        let window: Id = msg_send![self.webview, window];
        if parent.is_null() || window.is_null() {
            return;
        }
        let bounds: NSRect = msg_send![parent, bounds];
        let scale: f64 = msg_send![window, backingScaleFactor];
        let _: () = msg_send![self.view, setFrame: bounds];
        let _: () = msg_send![self.layer, setContentsScale: scale];
        let _: () = msg_send![self.layer, setNeedsDisplay];
    }

    /// Prépare le rendu de mpv dans le contexte OpenGL du calque. À faire avant de charger le film : sans rendu,
    /// mpv lirait le son sans image.
    unsafe fn render(&self, api: &Api, mpv: Mpv) -> Result<()> {
        self.release(api);
        let mut render: Ptr = std::ptr::null_mut();
        let code = with_gl(self.context, || {
            let mut init = GlInit { get_proc_address: proc_address, ctx: std::ptr::null_mut() };
            let params = [
                Param { kind: PARAM_API_TYPE, data: c"opengl".as_ptr() as *mut c_void },
                Param { kind: PARAM_OPENGL_INIT, data: (&mut init as *mut GlInit).cast() },
                Param { kind: 0, data: std::ptr::null_mut() },
            ];
            (api.render_create)(&mut render, mpv.0, params.as_ptr())
        });
        if code < 0 || render.is_null() {
            bail!("libmpv ne prépare pas le rendu OpenGL (code {code})");
        }
        (api.render_set_update)(render, Some(on_update), std::ptr::null_mut());
        self.render.set(render);
        Ok(())
    }

    /// Rend à mpv son rendu, dans le même contexte OpenGL. À faire avant d'arrêter mpv.
    unsafe fn release(&self, api: &Api) {
        let render = self.render.replace(std::ptr::null_mut());
        if !render.is_null() {
            with_gl(self.context, || (api.render_free)(render));
        }
    }

    /// Montre la vue du film, et rend le fond de la page transparent (ou l'inverse).
    unsafe fn show(&self, playing: bool) {
        if playing {
            self.fit();
        }
        let _: () = msg_send![self.view, setHidden: !playing];
        let draws: Id = msg_send![class!(NSNumber), numberWithBool: !playing];
        let key = NSString::from_str("drawsBackground");
        let _: () = msg_send![self.webview, setValue: draws, forKey: &*key];
    }
}

/// Sur le fil principal : la vue (créée à la première lecture) reçoit le rendu de mpv, puis est montrée.
fn attach(webview: Id, api: &Api, mpv: Mpv) -> Result<()> {
    SURFACE.with(|s| {
        let mut slot = s.borrow_mut();
        if slot.is_none() {
            *slot = Some(unsafe { Surface::install(webview)? });
        }
        let surface = slot.as_ref().context("vue du film absente")?;
        unsafe {
            surface.render(api, mpv)?;
            surface.show(true);
        }
        Ok(())
    })
}

/// L'image suit la fenêtre : déplacée vers un écran d'une autre finesse ou redimensionnée, la vue est remise à sa
/// taille et à sa finesse. Branché une seule fois, à la première lecture d'un film.
fn follow_window(window: &tauri::WebviewWindow) {
    static FOLLOWING: AtomicBool = AtomicBool::new(false);
    if FOLLOWING.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = window.app_handle().clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
            let _ = app.run_on_main_thread(|| {
                SURFACE.with(|s| {
                    if let Some(surface) = s.borrow().as_ref() {
                        unsafe { surface.fit() };
                    }
                });
            });
        }
    });
}

/// Pointeur de libmpv, dont les fonctions s'appellent depuis n'importe quel fil.
#[derive(Clone, Copy)]
struct Mpv(Ptr);
unsafe impl Send for Mpv {}
unsafe impl Sync for Mpv {}

fn text(s: &str) -> Result<CString> {
    CString::new(s).context("texte invalide pour mpv")
}

/// Pose les options du plan, puis démarre mpv (sans rien lire encore).
fn configure(api: &Api, mpv: Mpv, plan: &Plan) -> Result<()> {
    for (name, value) in &plan.options {
        let code = unsafe { (api.set_option_string)(mpv.0, text(name)?.as_ptr(), text(value)?.as_ptr()) };
        if code < 0 {
            bail!("libmpv refuse l'option {name} (code {code})");
        }
    }
    if unsafe { (api.initialize)(mpv.0) } < 0 {
        bail!("libmpv ne s'initialise pas");
    }
    Ok(())
}

fn load(api: &Api, mpv: Mpv, plan: &Plan) -> Result<()> {
    let playlist = text(plan.playlist.as_deref().context("rien à lire")?)?;
    let command = [c"loadlist".as_ptr(), playlist.as_ptr(), std::ptr::null()];
    if unsafe { (api.command)(mpv.0, command.as_ptr()) } < 0 {
        bail!("libmpv refuse la liste de lecture");
    }
    Ok(())
}

/// Un film en cours dans la fenêtre de Maku, ou une musique. `close` l'arrête.
pub struct Playback {
    mpv: Option<Mpv>,
    app: AppHandle,
}

extern "C" {
    fn setlocale(category: c_int, locale: *const c_char) -> *mut c_char;
}
const LC_NUMERIC: c_int = 4;

impl Playback {
    /// Démarre libmpv avec les réglages de `args` (la ligne de commande préparée pour le programme mpv), branche
    /// l'image d'un film sous la page de la fenêtre principale et lance la lecture.
    pub async fn open(app: &AppHandle, args: &[String]) -> Result<Playback> {
        let result = Self::start(app, args).await;
        if result.is_err() {
            FAILED.store(true, Ordering::Relaxed);
        }
        result
    }

    async fn start(app: &AppHandle, args: &[String]) -> Result<Playback> {
        let api = api().context("libmpv absente")?;
        let plan = plan(args)?;
        let mpv = Mpv(unsafe {
            // libmpv exige des nombres écrits à l'anglaise.
            setlocale(LC_NUMERIC, c"C".as_ptr());
            (api.create)()
        });
        if mpv.0.is_null() {
            bail!("libmpv ne démarre pas");
        }
        // À partir d'ici, tout échec arrête l'instance créée.
        let mut playback = Playback { mpv: Some(mpv), app: app.clone() };
        let started = async {
            configure(api, mpv, &plan)?;
            // Un film : mpv prépare son rendu dans la vue, qui est montrée. Une musique n'a rien à montrer.
            if has_video(&plan) {
                let _ = APP.set(app.clone());
                let window = app.get_webview_window("main").context("fenêtre principale introuvable")?;
                let (done, attached) = tokio::sync::oneshot::channel();
                window.with_webview(move |webview| {
                    let _ = done.send(attach(webview.inner().cast(), api, mpv).map_err(|e| format!("{e:#}")));
                })?;
                attached.await.context("la fenêtre s'est fermée")?.map_err(|e| anyhow!(e))?;
                follow_window(&window);
            }
            load(api, mpv, &plan)
        }
        .await;
        match started {
            Ok(()) => Ok(playback),
            Err(e) => {
                playback.close().await;
                Err(e)
            }
        }
    }

    /// Arrête le film : mpv rend d'abord son rendu (il dessine dans le calque), la vue est cachée et la page retrouve
    /// son fond, puis mpv s'arrête.
    pub async fn close(&mut self) {
        let Some(mpv) = self.mpv.take() else { return };
        let Some(api) = api() else { return };
        let (done, released) = tokio::sync::oneshot::channel();
        let asked = self.app.run_on_main_thread(move || {
            SURFACE.with(|s| {
                if let Some(surface) = s.borrow().as_ref() {
                    unsafe {
                        surface.release(api);
                        surface.show(false);
                    }
                }
            });
            let _ = done.send(());
        });
        if asked.is_ok() {
            let _ = released.await;
        }
        let _ = tauri::async_runtime::spawn_blocking(move || unsafe { (api.terminate_destroy)({ mpv }.0) }).await;
    }
}
