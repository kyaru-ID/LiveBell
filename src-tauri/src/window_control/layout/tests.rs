use super::*;

fn primary() -> Screen {
    Screen {
        name: Some("primary".into()),
        left: 0,
        top: 40,
        width: 1920,
        height: 1040,
        scale: 1.0,
    }
}

fn secondary() -> Screen {
    Screen {
        name: Some("external".into()),
        left: -2560,
        top: -300,
        width: 2560,
        height: 1400,
        scale: 2.0,
    }
}

fn rectangle() -> WindowLayout {
    WindowLayout {
        x: 123,
        y: 456,
        width: 390,
        height: 500,
        screen: None,
    }
}

#[test]
fn migrates_flat_and_main_only_to_startup_flow() {
    let raw = serde_json::to_string(&rectangle()).unwrap();
    let flat = parse_layouts(&raw, Flow::Horizontal).unwrap();
    assert_eq!(flat.horizontal, Some(rectangle()));
    assert!(flat.vertical.is_none());
    let nested = format!(r#"{{"main":{raw},"control":{raw},"home":{raw}}}"#);
    let migrated = parse_layouts(&nested, Flow::Vertical).unwrap();
    assert_eq!(migrated.control, Some(rectangle()));
    assert_eq!(migrated.home, Some(rectangle()));
    assert_eq!(migrated.vertical, Some(rectangle()));
    assert!(migrated.horizontal.is_none());
    let serialized = serde_json::to_string(&migrated).unwrap();
    let restarted = parse_layouts(&serialized, Flow::Horizontal).unwrap();
    assert_eq!(restarted.vertical, Some(rectangle()));
    assert!(restarted.horizontal.is_none());
}

#[test]
fn early_requests_wait_for_disk_and_preserve_all_saved_windows() {
    let mut state = LayoutState::default();
    assert!(state.current().is_none());
    assert!(state.begin_switch(Flow::Horizontal).is_none());
    assert!(state.begin_switch(Flow::Vertical).is_none());
    assert!(!state.store("main", &rectangle()).unwrap());
    assert!(!state.store("control", &rectangle()).unwrap());
    assert!(state.current().is_none());

    let horizontal = place(Flow::Horizontal, None, &[], &primary());
    let vertical = place(Flow::Vertical, None, &[], &secondary());
    let layouts = WindowLayouts {
        horizontal: Some(horizontal.clone()),
        vertical: Some(vertical.clone()),
        control: Some(rectangle()),
        home: Some(rectangle()),
        main: None,
    };
    let flow = state.initialize(layouts, Flow::Horizontal);
    assert_eq!(flow, Flow::Vertical);
    let (_, saved) = state.begin_switch(flow).unwrap();
    assert_eq!(saved, Some(vertical));
    assert_eq!(state.layouts.horizontal, Some(horizontal));
    assert_eq!(state.layouts.control, Some(rectangle()));
}

#[test]
fn startup_without_early_request_uses_config_and_skips_duplicate_switch() {
    let mut state = LayoutState::default();
    let flow = state.initialize(WindowLayouts::default(), Flow::Vertical);
    assert_eq!(flow, Flow::Vertical);
    assert!(state.begin_switch(flow).unwrap().1.is_none());
    state.phase = LayoutPhase::Active(flow);
    assert!(state.store("main", &rectangle()).unwrap());
    assert_eq!(state.current(), Some(rectangle()));
    assert!(state.begin_switch(flow).is_none());
    assert_eq!(state.current(), Some(rectangle()));
}

#[test]
fn ignores_intermediate_events_and_keeps_slots_separate_after_restart() {
    let mut state = LayoutState::default();
    let horizontal = place(Flow::Horizontal, None, &[], &primary());
    let vertical = place(Flow::Vertical, None, &[], &secondary());
    state.phase = LayoutPhase::Active(Flow::Horizontal);
    assert!(state.store("main", &horizontal).unwrap());
    assert!(state.begin_switch(Flow::Vertical).is_some());
    assert!(!state.store("main", &rectangle()).unwrap());
    assert!(state.store("control", &rectangle()).unwrap());
    state.phase = LayoutPhase::Active(Flow::Vertical);
    assert!(state.store("main", &vertical).unwrap());
    assert!(!state.store("main", &vertical).unwrap());
    let saved = serde_json::to_string(&state.layouts).unwrap();
    let restored = parse_layouts(&saved, Flow::Vertical).unwrap();
    assert_eq!(restored.horizontal, Some(horizontal));
    assert_eq!(restored.vertical, Some(vertical));
    assert_eq!(restored.control, Some(rectangle()));
}

#[test]
fn defaults_follow_work_area_and_logical_size() {
    let horizontal = place(Flow::Horizontal, None, &[], &primary());
    assert_eq!(
        (
            horizontal.x,
            horizontal.y,
            horizontal.width,
            horizontal.height
        ),
        (320, 64, 1280, 220)
    );
    let vertical = place(Flow::Vertical, None, &[], &secondary());
    assert_eq!(
        (vertical.x, vertical.y, vertical.width, vertical.height),
        (-768, -200, 720, 1200)
    );
}

#[test]
fn legacy_negative_coordinates_stay_on_secondary_without_rescaling() {
    let saved = WindowLayout {
        x: -2000,
        y: -240,
        width: 800,
        height: 1000,
        screen: None,
    };
    let target = place(
        Flow::Vertical,
        Some(&saved),
        &[primary(), secondary()],
        &primary(),
    );
    assert_eq!(
        target,
        WindowLayout {
            screen: Some(secondary()),
            ..saved
        }
    );
}

#[test]
fn monitor_reordering_and_scale_changes_preserve_logical_offsets() {
    let saved = WindowLayout {
        x: -2360,
        y: -220,
        width: 800,
        height: 1000,
        screen: Some(secondary()),
    };
    let moved = Screen {
        left: 1920,
        top: 20,
        scale: 1.5,
        ..secondary()
    };
    let target = place(
        Flow::Vertical,
        Some(&saved),
        &[primary(), moved],
        &primary(),
    );
    assert_eq!(
        (target.x, target.y, target.width, target.height),
        (2070, 80, 600, 750)
    );
}

#[test]
fn disconnected_monitor_and_oversized_bounds_fit_the_remaining_work_area() {
    let saved = WindowLayout {
        x: -620,
        y: -300,
        width: 2400,
        height: 1600,
        screen: Some(secondary()),
    };
    let small = Screen {
        width: 1024,
        height: 740,
        ..primary()
    };
    let target = place(
        Flow::Horizontal,
        Some(&saved),
        std::slice::from_ref(&small),
        &small,
    );
    assert_eq!(
        (target.x, target.y, target.width, target.height),
        (0, 40, 1024, 740)
    );
}

#[test]
fn restores_horizontal_window_at_livebell_minimum_size() {
    let saved = WindowLayout {
        width: 320,
        height: 160,
        screen: Some(primary()),
        ..rectangle()
    };
    let target = place(Flow::Horizontal, Some(&saved), &[primary()], &primary());
    assert_eq!((target.width, target.height), (320, 160));
}

#[test]
fn clamps_offscreen_positions_and_minimums_at_high_dpi() {
    let saved = WindowLayout {
        x: i32::MAX,
        y: i32::MIN,
        width: 10,
        height: 1,
        screen: None,
    };
    let target = place(Flow::Vertical, Some(&saved), &[secondary()], &secondary());
    assert_eq!(
        (target.x, target.y, target.width, target.height),
        (-640, -300, 640, 320)
    );
}

#[test]
fn per_label_minimums_keep_the_home_window_bigger() {
    assert_eq!(min_window_width("main"), MIN_WINDOW_WIDTH);
    assert_eq!(min_window_height("main"), MIN_WINDOW_HEIGHT);
    assert_eq!(min_window_width("home"), HOME_MIN_WINDOW_WIDTH);
    assert_eq!(min_window_height("home"), HOME_MIN_WINDOW_HEIGHT);
    assert_eq!(min_window_width("control"), CONTROL_MIN_WINDOW_WIDTH);
    assert_eq!(min_window_height("control"), CONTROL_MIN_WINDOW_HEIGHT);
}

#[test]
fn repeated_window_events_share_one_debounced_save() {
    let mut state = LayoutState::default();
    let now = Instant::now();
    assert!(state.schedule("main", rectangle(), now).is_none());
    assert!(state.pending.is_empty());
    state.phase = LayoutPhase::Active(Flow::Horizontal);
    let first = state.schedule("main", rectangle(), now).unwrap();
    let mut final_rect = rectangle();
    final_rect.width = 880;
    assert!(state
        .schedule("main", final_rect.clone(), now + Duration::from_millis(120))
        .is_none());
    assert!(state.pending["main"].deadline > first);
    assert!(state.flush_pending("main"));
    assert!(!state.flush_pending("main"));
    assert_eq!(state.current(), Some(final_rect.clone()));
    assert_eq!(state.layouts.main, Some(final_rect));
}

#[test]
fn debounce_is_tracked_per_label_and_keeps_a_move_just_before_switching() {
    let now = Instant::now();
    let mut state = LayoutState::default();
    state.phase = LayoutPhase::Active(Flow::Horizontal);
    let horizontal = place(Flow::Horizontal, None, &[], &primary());
    let vertical = place(Flow::Vertical, None, &[], &secondary());
    state.schedule("main", horizontal.clone(), now).unwrap();
    state.schedule("home", rectangle(), now).unwrap();
    assert!(state.begin_switch(Flow::Vertical).is_some());
    assert!(state.schedule("main", rectangle(), now).is_none());
    state.phase = LayoutPhase::Active(Flow::Vertical);
    state.store("main", &vertical).unwrap();
    assert!(!state.flush_pending("main"));
    assert!(state.flush_pending("home"));
    assert_eq!(state.layouts.main, Some(vertical.clone()));
    assert_eq!(state.layouts.home, Some(rectangle()));
    assert_eq!(state.layouts.horizontal, Some(horizontal));
    assert_eq!(state.layouts.vertical, Some(vertical));
}
