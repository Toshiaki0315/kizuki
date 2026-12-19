//! Keeping unsaved work when the window is closed or the app quits.
//!
//! The page knows whether its work (training range, thresholds, results...) is saved and tells
//! Rust through `set_unsaved`. While something is unsaved, closing the window or choosing Quit
//! is held back and the page is asked instead (`LEAVE_EVENT`); it asks the user, saves if they
//! want, and calls `leave` to go on. With nothing unsaved, both happen at once as usual.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

/// Event the page listens to; its payload is what was asked for ("close" or "quit").
pub const LEAVE_EVENT: &str = "leave-requested";

/// Id of the app's own Quit menu item (macOS quits on the predefined one without asking).
pub const QUIT_ID: &str = "quit";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Leave {
    Close,
    Quit,
}

/// Whether the page has work that is not saved in a project.
#[derive(Debug, Default)]
pub struct Unsaved(AtomicBool);

impl Unsaved {
    pub fn set(&self, unsaved: bool) {
        self.0.store(unsaved, Ordering::SeqCst);
    }

    pub fn get(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    /// What to do when the user asks to close or quit: go ahead, or hold it and ask the page.
    pub fn on_request(&self, request: Leave) -> Option<Leave> {
        self.get().then_some(request)
    }

    /// The page has answered: what it asked for goes ahead, and nothing is held back any more.
    pub fn confirm(&self, request: Leave) -> Leave {
        self.set(false);
        request
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closes_and_quits_at_once_when_everything_is_saved() {
        let unsaved = Unsaved::default();
        assert_eq!(unsaved.on_request(Leave::Close), None);
        assert_eq!(unsaved.on_request(Leave::Quit), None);
    }

    #[test]
    fn holds_back_and_asks_the_page_while_work_is_unsaved() {
        let unsaved = Unsaved::default();
        unsaved.set(true);
        assert_eq!(unsaved.on_request(Leave::Close), Some(Leave::Close));
        assert_eq!(unsaved.on_request(Leave::Quit), Some(Leave::Quit));
        unsaved.set(false);
        assert_eq!(unsaved.on_request(Leave::Quit), None);
    }

    #[test]
    fn an_answer_from_the_page_lets_the_close_through_without_asking_again() {
        let unsaved = Unsaved::default();
        unsaved.set(true);
        assert_eq!(unsaved.confirm(Leave::Close), Leave::Close);
        assert!(!unsaved.get());
        assert_eq!(unsaved.on_request(Leave::Close), None);
    }

    #[test]
    fn requests_travel_as_lowercase_words() {
        assert_eq!(serde_json::to_value(Leave::Quit).unwrap(), "quit");
        assert_eq!(
            serde_json::from_value::<Leave>("close".into()).unwrap(),
            Leave::Close
        );
        assert!(serde_json::from_value::<Leave>("reboot".into()).is_err());
    }
}
