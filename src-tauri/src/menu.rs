//! Japanese macOS menu bar (Tauri's default menu has English labels).
//!
//! Same structure as Tauri's default menu, with the wording macOS uses in Japanese apps,
//! plus the app's own File items (open a CSV, export reports), which are sent to the page.

use tauri::menu::{
    AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Runtime};

use crate::leave::QUIT_ID;

/// Event the page listens to; its payload is the action id (e.g. "open-csv").
pub const MENU_EVENT: &str = "menu";

/// Items the page enables and disables together (see `set_group_enabled`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Group {
    /// Report exports: only enabled once there are results to export.
    Export,
    /// Saving a project: only enabled once data is loaded.
    Project,
}

impl Group {
    pub fn items(self) -> &'static [Item] {
        match self {
            Group::Export => &[Item::ExportHtml, Item::ExportSummary, Item::ExportPoints],
            Group::Project => &[Item::SaveProject],
        }
    }

    /// The group named by the page ("export" or "project").
    pub fn parse(name: &str) -> Option<Group> {
        match name {
            "export" => Some(Group::Export),
            "project" => Some(Group::Project),
            _ => None,
        }
    }
}

/// Menu items: the app's own actions first, then standard items handled by macOS itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Item {
    Settings,
    OpenCsv,
    OpenProject,
    SaveProject,
    ExportHtml,
    ExportSummary,
    ExportPoints,
    About,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Quit,
    CloseWindow,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Fullscreen,
    Minimize,
    Maximize,
    Separator,
}

impl Item {
    /// Id of an app action (also the menu item id); None for items macOS handles.
    pub fn action(self) -> Option<&'static str> {
        match self {
            Item::Settings => Some("open-settings"),
            Item::OpenCsv => Some("open-csv"),
            Item::OpenProject => Some("open-project"),
            Item::SaveProject => Some("save-project"),
            Item::ExportHtml => Some("export-html"),
            Item::ExportSummary => Some("export-summary"),
            Item::ExportPoints => Some("export-points"),
            _ => None,
        }
    }

    /// Id of an item Rust handles itself: Quit, which first checks for unsaved work
    /// (see leave.rs). macOS would quit on the predefined item without asking.
    pub fn app_id(self) -> Option<&'static str> {
        match self {
            Item::Quit => Some(QUIT_ID),
            _ => None,
        }
    }

    pub fn initially_enabled(self) -> bool {
        !Group::Export.items().contains(&self) && !Group::Project.items().contains(&self)
    }

    fn accelerator(self) -> Option<&'static str> {
        match self {
            Item::Settings => Some("CmdOrCtrl+,"),
            Item::OpenCsv => Some("CmdOrCtrl+O"),
            Item::OpenProject => Some("CmdOrCtrl+Shift+O"),
            Item::SaveProject => Some("CmdOrCtrl+S"),
            Item::Quit => Some("CmdOrCtrl+Q"),
            _ => None,
        }
    }
}

const ACTIONS: [Item; 7] = [
    Item::Settings,
    Item::OpenCsv,
    Item::OpenProject,
    Item::SaveProject,
    Item::ExportHtml,
    Item::ExportSummary,
    Item::ExportPoints,
];

/// The action for a clicked menu item id, if it is one of the app's own.
pub fn action_for_id(id: &str) -> Option<&'static str> {
    ACTIONS
        .iter()
        .filter_map(|i| i.action())
        .find(|action| *action == id)
}

/// Window and Help menus are registered with macOS, which then adds its own items.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Normal,
    Window,
    Help,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Section {
    pub title: String,
    pub role: Role,
    pub items: Vec<Item>,
}

fn section(title: &str, role: Role, items: &[Item]) -> Section {
    Section {
        title: title.to_string(),
        role,
        items: items.to_vec(),
    }
}

pub fn layout(app_name: &str) -> Vec<Section> {
    use Item::*;
    vec![
        section(
            app_name,
            Role::Normal,
            &[
                About, Separator, Settings, Separator, Services, Separator, Hide, HideOthers,
                ShowAll, Separator, Quit,
            ],
        ),
        section(
            "ファイル",
            Role::Normal,
            &[
                OpenCsv,
                Separator,
                OpenProject,
                SaveProject,
                Separator,
                ExportHtml,
                ExportSummary,
                ExportPoints,
                Separator,
                CloseWindow,
            ],
        ),
        section(
            "編集",
            Role::Normal,
            &[Undo, Redo, Separator, Cut, Copy, Paste, SelectAll],
        ),
        section("表示", Role::Normal, &[Fullscreen]),
        section(
            "ウインドウ",
            Role::Window,
            &[Minimize, Maximize, Separator, CloseWindow],
        ),
        section("ヘルプ", Role::Help, &[]),
    ]
}

pub fn label(item: Item, app_name: &str) -> Option<String> {
    let text = match item {
        Item::About => return Some(format!("{app_name} について")),
        Item::Hide => return Some(format!("{app_name} を非表示")),
        Item::Quit => return Some(format!("{app_name} を終了")),
        Item::Settings => "設定…",
        Item::OpenCsv => "CSVを開く…",
        Item::OpenProject => "プロジェクトを開く…",
        Item::SaveProject => "プロジェクトを保存…",
        Item::ExportHtml => "HTMLレポートを出力…",
        Item::ExportSummary => "サマリーCSVを出力…",
        Item::ExportPoints => "時系列CSVを出力…",
        Item::Services => "サービス",
        Item::HideOthers => "ほかを非表示",
        Item::ShowAll => "すべてを表示",
        Item::CloseWindow => "ウインドウを閉じる",
        Item::Undo => "元に戻す",
        Item::Redo => "やり直し",
        Item::Cut => "切り取り",
        Item::Copy => "コピー",
        Item::Paste => "貼り付け",
        Item::SelectAll => "すべて選択",
        Item::Fullscreen => "フルスクリーンにする",
        Item::Minimize => "しまう",
        Item::Maximize => "拡大／縮小",
        Item::Separator => return None,
    };
    Some(text.to_string())
}

fn append<R: Runtime>(
    app: &AppHandle<R>,
    submenu: &Submenu<R>,
    item: Item,
    name: &str,
) -> tauri::Result<()> {
    if let Some(id) = item.action().or(item.app_id()) {
        let text = label(item, name).unwrap_or_default();
        let entry = MenuItem::with_id(app, id, text, item.initially_enabled(), item.accelerator())?;
        return submenu.append(&entry);
    }
    submenu.append(&predefined(app, item, name)?)
}

fn predefined<R: Runtime>(
    app: &AppHandle<R>,
    item: Item,
    name: &str,
) -> tauri::Result<PredefinedMenuItem<R>> {
    let text = label(item, name);
    let t = text.as_deref();
    match item {
        Item::Settings
        | Item::OpenCsv
        | Item::OpenProject
        | Item::SaveProject
        | Item::ExportHtml
        | Item::ExportSummary
        | Item::ExportPoints
        | Item::Quit => {
            unreachable!("app actions are plain menu items")
        }
        Item::About => {
            let about = AboutMetadata {
                name: Some(name.to_string()),
                version: Some(app.package_info().version.to_string()),
                ..Default::default()
            };
            PredefinedMenuItem::about(app, t, Some(about))
        }
        Item::Services => PredefinedMenuItem::services(app, t),
        Item::Hide => PredefinedMenuItem::hide(app, t),
        Item::HideOthers => PredefinedMenuItem::hide_others(app, t),
        Item::ShowAll => PredefinedMenuItem::show_all(app, t),
        Item::CloseWindow => PredefinedMenuItem::close_window(app, t),
        Item::Undo => PredefinedMenuItem::undo(app, t),
        Item::Redo => PredefinedMenuItem::redo(app, t),
        Item::Cut => PredefinedMenuItem::cut(app, t),
        Item::Copy => PredefinedMenuItem::copy(app, t),
        Item::Paste => PredefinedMenuItem::paste(app, t),
        Item::SelectAll => PredefinedMenuItem::select_all(app, t),
        Item::Fullscreen => PredefinedMenuItem::fullscreen(app, t),
        Item::Minimize => PredefinedMenuItem::minimize(app, t),
        Item::Maximize => PredefinedMenuItem::maximize(app, t),
        Item::Separator => PredefinedMenuItem::separator(app),
    }
}

/// Build the menu bar for `tauri::Builder::menu`.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let name = app.package_info().name.clone();
    let menu = Menu::new(app)?;
    for section in layout(&name) {
        let submenu = match section.role {
            Role::Normal => Submenu::new(app, &section.title, true)?,
            Role::Window => Submenu::with_id(app, WINDOW_SUBMENU_ID, &section.title, true)?,
            Role::Help => Submenu::with_id(app, HELP_SUBMENU_ID, &section.title, true)?,
        };
        for item in section.items {
            append(app, &submenu, item, &name)?;
        }
        menu.append(&submenu)?;
    }
    Ok(menu)
}

/// Enable or disable a group of items (the page calls this when data and results come and go).
pub fn set_group_enabled<R: Runtime>(
    app: &AppHandle<R>,
    group: Group,
    enabled: bool,
) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    for entry in menu.items()? {
        let Some(submenu) = entry.as_submenu() else {
            continue;
        };
        for id in group.items().iter().filter_map(|i| i.action()) {
            if let Some(item) = submenu.get(id).and_then(|k| k.as_menuitem().cloned()) {
                item.set_enabled(enabled)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_bar_has_japanese_titles_in_mac_order() {
        let titles: Vec<_> = layout("Kizuki").iter().map(|s| s.title.clone()).collect();
        assert_eq!(
            titles,
            ["Kizuki", "ファイル", "編集", "表示", "ウインドウ", "ヘルプ"]
        );
    }

    #[test]
    fn app_menu_uses_mac_japanese_wording() {
        let app = &layout("Kizuki")[0];
        let labels: Vec<_> = app
            .items
            .iter()
            .filter_map(|i| label(*i, "Kizuki"))
            .collect();
        assert_eq!(
            labels,
            [
                "Kizuki について",
                "設定…",
                "サービス",
                "Kizuki を非表示",
                "ほかを非表示",
                "すべてを表示",
                "Kizuki を終了"
            ]
        );
    }

    #[test]
    fn edit_menu_items() {
        let edit = &layout("Kizuki")[2];
        let labels: Vec<_> = edit
            .items
            .iter()
            .filter_map(|i| label(*i, "Kizuki"))
            .collect();
        assert_eq!(
            labels,
            [
                "元に戻す",
                "やり直し",
                "切り取り",
                "コピー",
                "貼り付け",
                "すべて選択"
            ]
        );
    }

    #[test]
    fn no_english_label_remains() {
        for section in layout("Kizuki") {
            for item in section.items {
                if let Some(text) = label(item, "Kizuki") {
                    // The app name and file-format acronyms stay in Latin letters.
                    let rest = text
                        .replace("Kizuki", "")
                        .replace("CSV", "")
                        .replace("HTML", "");
                    assert!(!rest.chars().any(|c| c.is_ascii_alphabetic()), "{text}");
                }
            }
        }
    }

    #[test]
    fn window_and_help_menus_are_registered_with_macos() {
        let sections = layout("Kizuki");
        let roles: Vec<_> = sections.iter().map(|s| s.role).collect();
        assert_eq!(roles[4], Role::Window);
        assert_eq!(roles[5], Role::Help);
    }

    #[test]
    fn file_menu_opens_csv_and_exports_reports() {
        let file = &layout("Kizuki")[1];
        let labels: Vec<_> = file
            .items
            .iter()
            .filter_map(|i| label(*i, "Kizuki"))
            .collect();
        assert_eq!(
            labels,
            [
                "CSVを開く…",
                "プロジェクトを開く…",
                "プロジェクトを保存…",
                "HTMLレポートを出力…",
                "サマリーCSVを出力…",
                "時系列CSVを出力…",
                "ウインドウを閉じる"
            ]
        );
    }

    #[test]
    fn app_actions_are_sent_to_the_page_by_id() {
        assert_eq!(Item::OpenCsv.action(), Some("open-csv"));
        assert_eq!(Item::Settings.action(), Some("open-settings"));
        assert_eq!(Item::ExportHtml.action(), Some("export-html"));
        assert_eq!(Item::ExportSummary.action(), Some("export-summary"));
        assert_eq!(Item::ExportPoints.action(), Some("export-points"));
        assert_eq!(Item::OpenProject.action(), Some("open-project"));
        assert_eq!(Item::SaveProject.action(), Some("save-project"));
        assert_eq!(action_for_id("save-project"), Some("save-project"));
        assert_eq!(Item::Copy.action(), None);
        assert_eq!(action_for_id("export-points"), Some("export-points"));
        assert_eq!(action_for_id("something-else"), None);
    }

    #[test]
    fn exports_start_disabled_until_there_are_results() {
        assert!(Item::OpenCsv.initially_enabled());
        assert!(Item::OpenProject.initially_enabled());
        for item in Group::Export.items().iter().chain(Group::Project.items()) {
            assert!(!item.initially_enabled());
        }
    }

    #[test]
    fn page_toggles_menu_groups_by_name() {
        assert_eq!(Group::parse("export"), Some(Group::Export));
        assert_eq!(Group::parse("project"), Some(Group::Project));
        assert_eq!(Group::parse("other"), None);
        assert_eq!(Group::Project.items(), &[Item::SaveProject]);
    }

    #[test]
    fn project_shortcuts() {
        assert_eq!(Item::SaveProject.accelerator(), Some("CmdOrCtrl+S"));
        assert_eq!(Item::OpenProject.accelerator(), Some("CmdOrCtrl+Shift+O"));
    }

    #[test]
    fn quit_is_handled_by_the_app_so_unsaved_work_is_not_lost() {
        assert_eq!(Item::Quit.app_id(), Some(QUIT_ID));
        assert_eq!(Item::Quit.accelerator(), Some("CmdOrCtrl+Q"));
        assert!(Item::Quit.initially_enabled());
        // Rust handles it: it is not sent to the page as a menu action.
        assert_eq!(Item::Quit.action(), None);
        assert_eq!(action_for_id(QUIT_ID), None);
        assert_eq!(Item::Copy.app_id(), None);
    }

    #[test]
    fn every_app_shortcut_is_unique_and_leaves_the_standard_ones_to_macos() {
        let shortcuts: Vec<_> = layout("Kizuki")
            .into_iter()
            .flat_map(|s| s.items)
            .filter_map(|item| item.accelerator().map(|a| (item, a)))
            .collect();
        let keys: std::collections::HashSet<_> = shortcuts.iter().map(|(_, a)| *a).collect();
        assert_eq!(keys.len(), shortcuts.len(), "{shortcuts:?}");
        // Cut, copy, paste, select all, undo, close window, minimize, hide: macOS's own.
        for taken in ["C", "V", "X", "A", "Z", "W", "M", "H"] {
            assert!(
                !keys.contains(format!("CmdOrCtrl+{taken}").as_str()),
                "{taken}"
            );
        }
        // Settings is in the app menu, as in every Mac app.
        assert!(layout("Kizuki")[0].items.contains(&Item::Settings));
        assert_eq!(Item::Settings.accelerator(), Some("CmdOrCtrl+,"));
        assert_eq!(Item::OpenCsv.accelerator(), Some("CmdOrCtrl+O"));
    }

    #[test]
    fn separators_have_no_label() {
        assert_eq!(label(Item::Separator, "Kizuki"), None);
    }
}
