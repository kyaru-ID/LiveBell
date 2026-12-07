//! Windows 改变弹幕层可见性、最小化或置顶状态后，按用户显示意图恢复窗口。

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, IsIconic, IsWindowVisible, SetWindowPos, ShowWindow, GWL_EXSTYLE,
    HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SW_SHOWNOACTIVATE,
    WS_EX_TOPMOST,
};

use super::{sync_click_through, EditModeState};

const CHECK_INTERVAL: Duration = Duration::from_millis(500);
const REPAIR_INTERVAL: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug)]
struct OverlayWindowStatus {
    visible: bool,
    minimized: bool,
    topmost: bool,
}

impl OverlayWindowStatus {
    fn read(hwnd: HWND) -> Self {
        // 句柄来自当前 WebView 或本模块测试自己创建的窗口。
        unsafe {
            Self {
                visible: IsWindowVisible(hwnd).as_bool(),
                minimized: IsIconic(hwnd).as_bool(),
                topmost: (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0) != 0,
            }
        }
    }

    fn needs_repair(self, should_be_visible: bool) -> bool {
        should_be_visible && (!self.visible || self.minimized || !self.topmost)
    }
}

fn repair_if_needed(hwnd: HWND, should_be_visible: bool) -> windows::core::Result<bool> {
    let status = OverlayWindowStatus::read(hwnd);
    if !status.needs_repair(should_be_visible) {
        return Ok(false);
    }

    unsafe {
        if !status.visible || status.minimized {
            // 返回值表示此前是否可见，不是执行是否成功；恢复时不激活当前弹幕窗。
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
        )?;
    }
    Ok(true)
}

pub(super) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(CHECK_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut last_repair = Instant::now() - REPAIR_INTERVAL;

        loop {
            interval.tick().await;
            if !app.state::<EditModeState>().overlay_should_be_visible() {
                continue;
            }
            let Some(window) = app.get_webview_window("main") else {
                continue;
            };
            let Ok(hwnd) = window.hwnd() else {
                continue;
            };
            if !OverlayWindowStatus::read(hwnd).needs_repair(true)
                || last_repair.elapsed() < REPAIR_INTERVAL
            {
                continue;
            }
            last_repair = Instant::now();

            let app_for_repair = app.clone();
            if let Err(error) = app.run_on_main_thread(move || {
                // 排队后用户可能刚通过快捷键或托盘隐藏弹幕层，必须再次核对显示意图。
                let should_be_visible = app_for_repair
                    .state::<EditModeState>()
                    .overlay_should_be_visible();
                if !should_be_visible {
                    return;
                }
                let Ok(hwnd) = window.hwnd() else {
                    return;
                };
                match repair_if_needed(hwnd, should_be_visible) {
                    Ok(true) => {
                        if let Err(error) = sync_click_through(&app_for_repair) {
                            tracing::warn!(target: "livebell::window", error = %error,
                                "failed to restore overlay click-through after desktop change");
                        }
                    }
                    Ok(false) => {}
                    Err(error) => {
                        tracing::warn!(target: "livebell::window", error = %error,
                            "failed to restore overlay visibility or topmost state");
                    }
                }
            }) {
                tracing::warn!(target: "livebell::window", error = %error,
                    "failed to schedule overlay visibility repair");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetForegroundWindow, HWND_NOTOPMOST, SW_HIDE,
        SW_SHOWMINNOACTIVE, WS_EX_TOOLWINDOW, WS_MINIMIZEBOX, WS_POPUP,
    };

    #[test]
    fn repairs_only_when_the_user_wants_the_overlay_visible() {
        for status in [
            OverlayWindowStatus {
                visible: false,
                minimized: false,
                topmost: true,
            },
            OverlayWindowStatus {
                visible: true,
                minimized: true,
                topmost: true,
            },
            OverlayWindowStatus {
                visible: true,
                minimized: false,
                topmost: false,
            },
        ] {
            assert!(status.needs_repair(true));
            assert!(!status.needs_repair(false));
        }
        let normal = OverlayWindowStatus {
            visible: true,
            minimized: false,
            topmost: true,
        };
        assert!(!normal.needs_repair(true));
    }

    struct TestWindow(HWND);

    impl TestWindow {
        fn new() -> Self {
            // 仅创建测试自己的无主工具窗，放在屏幕外，避免改动用户现有窗口。
            let hwnd = unsafe {
                CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    w!("STATIC"),
                    w!("LiveBell overlay recovery test"),
                    WS_POPUP | WS_MINIMIZEBOX,
                    -32000,
                    -32000,
                    16,
                    16,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("创建屏幕外测试窗口");
            Self(hwnd)
        }
    }

    impl Drop for TestWindow {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyWindow(self.0);
            }
        }
    }

    fn assert_restored_without_focus_change(hwnd: HWND) {
        let foreground = unsafe { GetForegroundWindow() };
        assert!(repair_if_needed(hwnd, true).expect("恢复测试窗口"));
        let status = OverlayWindowStatus::read(hwnd);
        assert!(status.visible);
        assert!(!status.minimized);
        assert!(status.topmost);
        assert_eq!(
            unsafe { GetForegroundWindow() },
            foreground,
            "恢复不得抢占前台焦点"
        );
    }

    #[test]
    fn native_window_recovers_hidden_minimized_and_topmost_without_activation() {
        let window = TestWindow::new();
        assert!(!OverlayWindowStatus::read(window.0).visible);
        assert_restored_without_focus_change(window.0);

        unsafe {
            let _ = ShowWindow(window.0, SW_SHOWMINNOACTIVE);
        }
        assert!(OverlayWindowStatus::read(window.0).minimized);
        assert_restored_without_focus_change(window.0);

        unsafe {
            SetWindowPos(
                window.0,
                Some(HWND_NOTOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
            )
            .expect("撤销测试窗口置顶");
        }
        assert!(!OverlayWindowStatus::read(window.0).topmost);
        assert_restored_without_focus_change(window.0);

        // 模拟守卫排队之后用户主动隐藏，晚到的恢复不得把窗口重新显示。
        unsafe {
            let _ = ShowWindow(window.0, SW_HIDE);
        }
        assert!(!repair_if_needed(window.0, false).expect("取消窗口恢复"));
        assert!(!OverlayWindowStatus::read(window.0).visible);
    }
}
