// iOS has no system browser command and no Android-style bridge, so links and sign-in pages open from here. Plain links
// leave for Safari. A sign-in page opens in a Safari sheet over the app instead: iOS suspends an app within seconds of
// leaving it, and the sign-in's callback server on 127.0.0.1 (siwc.rs) has to be awake when OpenAI redirects to it.
use block2::Block;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::{class, msg_send};
use std::ffi::CString;

#[link(name = "SafariServices", kind = "framework")]
unsafe extern "C" {}

unsafe fn ns_url(u: &str) -> Option<Retained<AnyObject>> {
    let c = CString::new(u).ok()?;
    let s: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()];
    msg_send![class!(NSURL), URLWithString: &*s?]
}

// the view controller on top of the key window, where a sheet is presented from
unsafe fn top() -> Option<Retained<AnyObject>> {
    let app: Retained<AnyObject> = msg_send![class!(UIApplication), sharedApplication];
    let scenes: Retained<AnyObject> = msg_send![&*app, connectedScenes];
    let all: Retained<AnyObject> = msg_send![&*scenes, allObjects];
    let n: usize = msg_send![&*all, count];
    for i in 0..n {
        let scene: Retained<AnyObject> = msg_send![&*all, objectAtIndex: i];
        let is_window_scene: Bool = msg_send![&*scene, isKindOfClass: class!(UIWindowScene)];
        if !is_window_scene.as_bool() {
            continue;
        }
        let Some(window): Option<Retained<AnyObject>> = msg_send![&*scene, keyWindow] else { continue };
        let mut vc: Option<Retained<AnyObject>> = msg_send![&*window, rootViewController];
        while let Some(v) = vc {
            let above: Option<Retained<AnyObject>> = msg_send![&*v, presentedViewController];
            if above.is_none() {
                return Some(v);
            }
            vc = above;
        }
    }
    None
}

pub fn open(u: &str) {
    let u = u.to_string();
    dispatch2::DispatchQueue::main().exec_async(move || unsafe {
        let Some(url) = ns_url(&u) else { return };
        let app: Retained<AnyObject> = msg_send![class!(UIApplication), sharedApplication];
        let opts: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionary];
        let done: Option<&Block<dyn Fn(Bool)>> = None;
        let _: () = msg_send![&*app, openURL: &*url, options: &*opts, completionHandler: done];
    });
}

pub fn sheet(u: &str) {
    let u = u.to_string();
    dispatch2::DispatchQueue::main().exec_async(move || unsafe {
        let (Some(cls), Some(url), Some(host)) = (AnyClass::get(c"SFSafariViewController"), ns_url(&u), top()) else {
            open(&u);
            return;
        };
        let vc: Retained<AnyObject> = msg_send![msg_send![cls, alloc], initWithURL: &*url];
        let done: Option<&Block<dyn Fn()>> = None;
        let _: () = msg_send![&*host, presentViewController: &*vc, animated: Bool::YES, completion: done];
    });
}

// closes the sign-in sheet once the sign-in finished, failed or was cancelled
pub fn close_sheet() {
    dispatch2::DispatchQueue::main().exec_async(|| unsafe {
        let (Some(cls), Some(v)) = (AnyClass::get(c"SFSafariViewController"), top()) else { return };
        let is_sheet: Bool = msg_send![&*v, isKindOfClass: cls];
        if is_sheet.as_bool() {
            let done: Option<&Block<dyn Fn()>> = None;
            let _: () = msg_send![&*v, dismissViewControllerAnimated: Bool::YES, completion: done];
        }
    });
}
