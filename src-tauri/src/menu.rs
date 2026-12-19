//! Japanese macOS menu bar (Tauri's default menu has English labels).
//!
//! Same structure as Tauri's default menu, with the wording macOS uses in Japanese apps.

use tauri::menu::{
    AboutMetadata, Menu, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Runtime};

/// Standard menu items, all handled by macOS itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Item {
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
                About, Separator, Services, Separator, Hide, HideOthers, ShowAll, Separator, Quit,
            ],
        ),
        section("ファイル", Role::Normal, &[CloseWindow]),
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

fn predefined<R: Runtime>(
    app: &AppHandle<R>,
    item: Item,
    name: &str,
) -> tauri::Result<PredefinedMenuItem<R>> {
    let text = label(item, name);
    let t = text.as_deref();
    match item {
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
        Item::Quit => PredefinedMenuItem::quit(app, t),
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
            submenu.append(&predefined(app, item, &name)?)?;
        }
        menu.append(&submenu)?;
    }
    Ok(menu)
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
                    let rest = text.replace("Kizuki", "");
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
    fn separators_have_no_label() {
        assert_eq!(label(Item::Separator, "Kizuki"), None);
    }
}
