mod placement;
#[cfg(test)]
mod tests;

use placement::{place, Screen};
use std::collections::HashMap;
use std::fs;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Listener, Manager, PhysicalPosition, PhysicalSize, Position, Size};

const WINDOW_LAYOUT_FILE: &str = "window-layout.json";
const MIN_WINDOW_WIDTH: u32 = 320;
const MIN_WINDOW_HEIGHT: u32 = 160;
const CONTROL_MIN_WINDOW_WIDTH: u32 = 440;
const CONTROL_MIN_WINDOW_HEIGHT: u32 = 420;
// 主界面（home）比设置窗大，且不能小于它的创建尺寸，否则「记录上次大小」会把它压小。
const HOME_MIN_WINDOW_WIDTH: u32 = 800;
const HOME_MIN_WINDOW_HEIGHT: u32 = 520;
const CONTROL_WINDOW_MARGIN: i32 = 32;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Flow {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WindowLayout {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    screen: Option<Screen>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WindowLayouts {
    horizontal: Option<WindowLayout>,
    vertical: Option<WindowLayout>,
    // 保留旧版读取的 main，镜像最近使用的弹幕层布局。
    main: Option<WindowLayout>,
    control: Option<WindowLayout>,
    home: Option<WindowLayout>,
}

impl WindowLayouts {
    fn slot(&mut self, flow: Flow) -> &mut Option<WindowLayout> {
        match flow {
            Flow::Horizontal => &mut self.horizontal,
            Flow::Vertical => &mut self.vertical,
        }
    }
}

#[derive(Clone, Copy)]
enum LayoutPhase {
    Starting(Option<Flow>),
    Inactive,
    Active(Flow),
}

struct LayoutState {
    phase: LayoutPhase,
    layouts: WindowLayouts,
    pending: HashMap<String, PendingSave>,
}

impl Default for LayoutState {
    fn default() -> Self {
        Self {
            phase: LayoutPhase::Starting(None),
            layouts: WindowLayouts::default(),
            pending: HashMap::new(),
        }
    }
}

impl LayoutState {
    fn initialize(&mut self, layouts: WindowLayouts, configured: Flow) -> Flow {
        let requested = match self.phase {
            LayoutPhase::Starting(Some(flow)) => flow,
            _ => configured,
        };
        self.layouts = layouts;
        self.phase = LayoutPhase::Inactive;
        requested
    }

    fn begin_switch(&mut self, flow: Flow) -> Option<(LayoutPhase, Option<WindowLayout>)> {
        match self.phase {
            LayoutPhase::Starting(_) => {
                self.phase = LayoutPhase::Starting(Some(flow));
                None
            }
            LayoutPhase::Active(current) if current == flow => None,
            previous => {
                // 切换前立即接收最近一次可见窗口事件；旧计时器不能再覆盖新方向。
                self.flush_pending("main");
                self.phase = LayoutPhase::Inactive;
                Some((previous, self.layouts.slot(flow).clone()))
            }
        }
    }

    fn current(&mut self) -> Option<WindowLayout> {
        match self.phase {
            LayoutPhase::Active(flow) => self.layouts.slot(flow).clone(),
            _ => None,
        }
    }

    fn store(&mut self, label: &str, layout: &WindowLayout) -> Result<bool, String> {
        let target = match (label, self.phase) {
            (_, LayoutPhase::Starting(_)) => return Ok(false),
            ("main", LayoutPhase::Active(flow)) => self.layouts.slot(flow),
            ("main", LayoutPhase::Inactive) => return Ok(false),
            ("control", _) => &mut self.layouts.control,
            ("home", _) => &mut self.layouts.home,
            _ => return Err(format!("unsupported window layout label: {label}")),
        };
        if target.as_ref() == Some(layout) {
            return Ok(false);
        }
        *target = Some(layout.clone());
        if label == "main" {
            self.layouts.main = Some(layout.clone());
        }
        Ok(true)
    }
}

fn layout_state(app: &AppHandle) -> Result<tauri::State<'_, Mutex<LayoutState>>, String> {
    app.try_state::<Mutex<LayoutState>>()
        .ok_or_else(|| "window layout state not registered".to_string())
}

// 窗口恢复和切换不能持有状态锁，Windows 会同步发送 Moved/Resized。
// 仅接收可见期间的有效几何信息，隐藏后无需再访问（可能已最小化的）窗口。
const LAYOUT_SAVE_DEBOUNCE: Duration = Duration::from_millis(400);

struct PendingSave {
    layout: WindowLayout,
    deadline: Instant,
}

impl LayoutState {
    fn can_capture(&self, label: &str) -> bool {
        match self.phase {
            LayoutPhase::Starting(_) => false,
            LayoutPhase::Inactive => label != "main",
            LayoutPhase::Active(_) => true,
        }
    }

    // 每个窗口只启动一个等待任务，后续事件更新截止时间和最后一个有效矩形。
    fn schedule(&mut self, label: &str, layout: WindowLayout, now: Instant) -> Option<Instant> {
        if !self.can_capture(label) {
            return None;
        }
        let deadline = now + LAYOUT_SAVE_DEBOUNCE;
        self.pending
            .insert(label.to_owned(), PendingSave { layout, deadline })
            .is_none()
            .then_some(deadline)
    }

    fn flush_pending(&mut self, label: &str) -> bool {
        self.pending
            .remove(label)
            .is_some_and(|entry| self.store(label, &entry.layout).unwrap_or(false))
    }
}

fn visible_and_restored(window: &tauri::WebviewWindow) -> bool {
    window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true)
}

pub fn save_window_layout(app: AppHandle) -> Result<WindowLayout, String> {
    let state = layout_state(&app)?;
    let layout = current_window_layout(&app, "main")?;
    let visible = app
        .get_webview_window("main")
        .as_ref()
        .is_some_and(visible_and_restored);
    let mut state = state.lock().map_err(|error| error.to_string())?;
    let changed = if visible {
        state.pending.remove("main");
        state.store("main", &layout)?
    } else {
        state.flush_pending("main")
    };
    if changed {
        write_window_layouts(&app, &state.layouts)?;
    }
    Ok(state.current().unwrap_or(layout))
}

pub fn load_window_layout(app: AppHandle) -> Result<Option<WindowLayout>, String> {
    let state = layout_state(&app)?;
    let mut state = state.lock().map_err(|error| error.to_string())?;
    Ok(state.current())
}

#[derive(Deserialize)]
struct LayoutConfig {
    appearance: FlowConfig,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlowConfig {
    message_flow: Flow,
}

pub(super) fn restore_window_layout(app: &AppHandle) {
    app.manage(Mutex::new(LayoutState::default()));
    // 配置事件在写入锁中广播，只取事件内的方向，不能再调用 read_app_config。
    let handle = app.clone();
    app.listen("app-config-changed", move |event| {
        let Ok(config) = serde_json::from_str::<LayoutConfig>(event.payload()) else {
            return;
        };
        let app = handle.clone();
        if let Err(error) = handle.run_on_main_thread(move || {
            if let Err(error) = apply_layout_request(&app, config.appearance.message_flow, None) {
                tracing::warn!(target: "livebell::window", %error, "切换弹幕层布局失败");
            }
        }) {
            tracing::warn!(target: "livebell::window", %error, "无法调度弹幕层布局切换");
        }
    });
    let flow = match crate::app_config::read_app_config(app) {
        Ok(config) if config.appearance.message_flow == "vertical" => Flow::Vertical,
        _ => Flow::Horizontal,
    };
    let layouts = read_window_layouts(app, flow).unwrap_or_else(|error| {
        tracing::warn!(target: "livebell::window", %error, "无法读取窗口布局");
        WindowLayouts::default()
    });
    let control = layouts.control.clone();
    if let Err(error) = apply_layout_request(app, flow, Some(layouts)) {
        tracing::warn!(target: "livebell::window", %error, "恢复弹幕层布局失败");
    }
    if let Some(layout) = control {
        restore_window_layout_for_label(app, "control", &layout);
    } else {
        position_control_window_below_overlay(app);
    }
}

pub(super) fn home_window_layout(app: &AppHandle) -> Option<WindowLayout> {
    let state = layout_state(app).ok()?;
    let state = state.lock().ok()?;
    state.layouts.home.clone()
}

fn apply_layout_request(
    app: &AppHandle,
    flow: Flow,
    startup: Option<WindowLayouts>,
) -> Result<(), String> {
    let state = layout_state(app)?;
    let (flow, previous, saved) = {
        let mut state = state.lock().map_err(|error| error.to_string())?;
        let flow = match startup {
            Some(layouts) => state.initialize(layouts, flow),
            None => flow,
        };
        let Some((previous, saved)) = state.begin_switch(flow) else {
            return Ok(());
        };
        (flow, previous, saved)
    };
    let result = apply_overlay_layout(app, flow, saved.as_ref());
    let mut state = state.lock().map_err(|error| error.to_string())?;
    match result {
        Ok(target) => {
            state.phase = LayoutPhase::Active(flow);
            state.store("main", &target)?;
            state.layouts.main = Some(target);
            write_window_layouts(app, &state.layouts)
        }
        Err(error) => {
            state.phase = previous;
            Err(error)
        }
    }
}

fn apply_overlay_layout(
    app: &AppHandle,
    flow: Flow,
    saved: Option<&WindowLayout>,
) -> Result<WindowLayout, String> {
    let window = app
        .get_webview_window("main")
        .ok_or("main window not found")?;
    let screens: Vec<_> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(Screen::from)
        .collect();
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let fallback = monitor
        .as_ref()
        .map(Screen::from)
        .or_else(|| screens.first().cloned())
        .ok_or("no monitor available")?;
    let target = place(flow, saved, &screens, &fallback);
    window
        .set_position(PhysicalPosition::new(target.x, target.y))
        .map_err(|error| error.to_string())?;
    window
        .set_size(PhysicalSize::new(target.width, target.height))
        .map_err(|error| error.to_string())?;
    Ok(target)
}

pub(super) fn restore_window_layout_for_label(app: &AppHandle, label: &str, layout: &WindowLayout) {
    let Some(window) = app.get_webview_window(label) else {
        tracing::warn!(
            target: "livebell::window",
            label = label,
            "window not found when restoring layout"
        );
        return;
    };

    let size = PhysicalSize::new(
        layout.width.max(min_window_width(label)),
        layout.height.max(min_window_height(label)),
    );
    // 保存的是窗口可见区（inner）尺寸，这里也必须用它去恢复；混用 outer_size 与 set_size
    // 会把窗口边框（Windows 上大约 +16/+39）叠加进去，点一次托盘窗口就长一点。
    if let Err(error) = window.set_size(Size::Physical(PhysicalSize::new(size.width, size.height)))
    {
        tracing::warn!(
            target: "livebell::window",
            label = label,
            error = %error,
            "failed to restore window size"
        );
    }

    let position = clamp_window_position(&window, PhysicalPosition::new(layout.x, layout.y), size);
    if let Err(error) = window.set_position(Position::Physical(position)) {
        tracing::warn!(
            target: "livebell::window",
            label = label,
            error = %error,
            "failed to restore window position"
        );
    }

    tracing::info!(
        target: "livebell::window",
        label = label,
        x = position.x,
        y = position.y,
        width = size.width,
        height = size.height,
        "window layout restored"
    );
}

fn position_control_window_below_overlay(app: &AppHandle) {
    let position = || -> Result<PhysicalPosition<i32>, String> {
        let main = app
            .get_webview_window("main")
            .ok_or_else(|| "main window not found".to_string())?;
        let control = app
            .get_webview_window("control")
            .ok_or_else(|| "control window not found".to_string())?;
        let main_position = main.outer_position().map_err(|error| error.to_string())?;
        let main_size = main.outer_size().map_err(|error| error.to_string())?;
        let control_size = control.outer_size().map_err(|error| error.to_string())?;

        let x = main_position.x + (main_size.width as i32 - control_size.width as i32) / 2;
        let y = main_position.y + main_size.height as i32 + CONTROL_WINDOW_MARGIN;

        Ok(clamp_window_position(
            &control,
            PhysicalPosition::new(x, y),
            control_size,
        ))
    };

    match position() {
        Ok(position) => {
            if let Some(window) = app.get_webview_window("control") {
                if let Err(error) = window.set_position(Position::Physical(position)) {
                    tracing::warn!(
                        target: "livebell::window",
                        error = %error,
                        "failed to position control window"
                    );
                }
            }
        }
        Err(error) => tracing::warn!(
            target: "livebell::window",
            error = %error,
            "failed to calculate control window position"
        ),
    }
}

fn current_window_layout(app: &AppHandle, label: &str) -> Result<WindowLayout, String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("window not found: {}", label))?;
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let screen = if label == "main" {
        window
            .current_monitor()
            .ok()
            .flatten()
            .as_ref()
            .map(Screen::from)
    } else {
        None
    };

    Ok(WindowLayout {
        x: position.x,
        y: position.y,
        width: size.width.max(min_window_width(label)),
        height: size.height.max(min_window_height(label)),
        screen,
    })
}

pub(super) fn schedule_window_layout_save(app: &AppHandle, label: &str) {
    // Tauri 的首批窗口事件可能早于 setup；未注册或正在应用布局时忽略这些事件。
    let Ok(state) = layout_state(app) else {
        return;
    };
    if !state.lock().is_ok_and(|state| state.can_capture(label)) {
        return;
    }
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    if !visible_and_restored(&window) {
        return;
    }
    let Ok(layout) = current_window_layout(app, label) else {
        return;
    };
    let Some(mut deadline) = state
        .lock()
        .ok()
        .and_then(|mut state| state.schedule(label, layout, Instant::now()))
    else {
        return;
    };
    let handle = app.clone();
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep_until(deadline.into()).await;
            let Ok(state) = layout_state(&handle) else {
                return;
            };
            let Ok(mut state) = state.lock() else {
                return;
            };
            let Some(pending) = state.pending.get(&label) else {
                return;
            };
            if pending.deadline > Instant::now() {
                deadline = pending.deadline;
                continue;
            }
            if state.flush_pending(&label) {
                if let Err(error) = write_window_layouts(&handle, &state.layouts) {
                    tracing::warn!(target: "livebell::window", %label, %error, "保存窗口布局失败");
                }
            }
            return;
        }
    });
}

fn read_window_layouts(app: &AppHandle, flow: Flow) -> Result<WindowLayouts, String> {
    let path = window_layout_path(app)?;
    if !path.exists() {
        return Ok(WindowLayouts::default());
    }

    let content = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    parse_layouts(&content, flow)
}

fn parse_layouts(content: &str, flow: Flow) -> Result<WindowLayouts, String> {
    let value: serde_json::Value =
        serde_json::from_str(content).map_err(|error| error.to_string())?;
    let mut layouts: WindowLayouts =
        serde_json::from_value(value.clone()).map_err(|error| error.to_string())?;
    if layouts.horizontal.is_none() && layouts.vertical.is_none() {
        let legacy = value
            .get("main")
            .or_else(|| value.get("width").map(|_| &value));
        if let Some(rect) = legacy {
            *layouts.slot(flow) =
                serde_json::from_value(rect.clone()).map_err(|error| error.to_string())?;
        }
    }
    Ok(layouts)
}

fn write_window_layouts(app: &AppHandle, layout: &WindowLayouts) -> Result<(), String> {
    let path = window_layout_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }

    let content = serde_json::to_string_pretty(layout).map_err(|error| error.to_string())?;
    fs::write(path, content).map_err(|error| error.to_string())
}

fn min_window_width(label: &str) -> u32 {
    match label {
        "main" => MIN_WINDOW_WIDTH,
        "home" => HOME_MIN_WINDOW_WIDTH,
        _ => CONTROL_MIN_WINDOW_WIDTH,
    }
}

fn min_window_height(label: &str) -> u32 {
    match label {
        "main" => MIN_WINDOW_HEIGHT,
        "home" => HOME_MIN_WINDOW_HEIGHT,
        _ => CONTROL_MIN_WINDOW_HEIGHT,
    }
}

fn clamp_window_position(
    window: &tauri::WebviewWindow,
    position: PhysicalPosition<i32>,
    window_size: PhysicalSize<u32>,
) -> PhysicalPosition<i32> {
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return position;
    };
    let work_area = monitor.work_area();
    let min_x = work_area.position.x;
    let min_y = work_area.position.y;
    let max_x = min_x + work_area.size.width.saturating_sub(window_size.width) as i32;
    let max_y = min_y + work_area.size.height.saturating_sub(window_size.height) as i32;

    PhysicalPosition::new(
        position.x.clamp(min_x, max_x.max(min_x)),
        position.y.clamp(min_y, max_y.max(min_y)),
    )
}

fn window_layout_path(_app: &AppHandle) -> Result<std::path::PathBuf, String> {
    crate::portable::data_root().map(|path| path.join(WINDOW_LAYOUT_FILE))
}
