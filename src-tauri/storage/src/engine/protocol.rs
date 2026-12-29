use std::io::{self, BufRead, Read};

use serde_json::Value;

use super::invalid;

const MAX_LINE: u64 = 64 * 1024;
const STAGES: &[&str] = &["download", "verify", "load", "separate", "write"];

/// Read a bounded UTF-8 JSON Lines stream. Missing/duplicate terminal events,
/// invalid progress or a disconnected UI are failures, never partial successes.
pub(super) fn receive(
    mut stream: impl BufRead,
    progress: impl Fn(Value) -> io::Result<()>,
) -> io::Result<Value> {
    let mut result = None;
    let mut line = Vec::new();
    loop {
        line.clear();
        let size = (&mut stream)
            .take(MAX_LINE + 1)
            .read_until(b'\n', &mut line)?;
        if size == 0 {
            break;
        }
        if result.is_some() || size as u64 > MAX_LINE {
            return Err(invalid("Недопустимая длина или порядок сообщений модуля"));
        }
        let event: Value = serde_json::from_slice(&line)
            .map_err(|_| invalid("Модуль вернул некорректный JSON"))?;
        match event.get("type").and_then(Value::as_str) {
            Some("progress") => {
                let fraction = event.get("fraction").and_then(Value::as_f64);
                let stage = event.get("stage").and_then(Value::as_str);
                let device = event.get("device").and_then(Value::as_str);
                if !fraction.is_some_and(|v| (0.0..=1.0).contains(&v))
                    || !stage.is_some_and(|s| STAGES.contains(&s))
                    || !matches!(device, Some("cpu" | "cuda"))
                {
                    return Err(invalid("Недопустимое сообщение о ходе разделения"));
                }
                progress(event)?;
            }
            Some("result") => result = Some(event),
            Some("error") => {
                let message = event
                    .get("message")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Ошибка модуля разделения");
                return Err(io::Error::other(
                    message.chars().take(2048).collect::<String>(),
                ));
            }
            _ => return Err(invalid("Неизвестное сообщение модуля разделения")),
        }
    }
    result.ok_or_else(|| invalid("Модуль завершился без результата. Проверьте установку модуля"))
}
