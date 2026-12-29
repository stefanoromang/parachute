//! Consume only the fixed, value-free export from app/activity-files.js.
//! The native route has no profile path and never stores a row.
use std::{
    fmt::Write,
    io::{self, IsTerminal, Read},
};

pub const MAX_ROWS: usize = 200;
const MAX_BYTES: u64 = 64 * 1024;
const HEADER: &str = "timestamp_utc,category,action,outcome,reviewed";
const OUTCOMES: [&str; 10] = [
    "Completed",
    "Sent",
    "Unconfirmed",
    "Declined",
    "Stopped",
    "Timed out",
    "Cancelled",
    "Paused",
    "Not completed",
    "No change",
];

pub fn summarize(outcomes: &[&str]) -> Result<String, &'static str> {
    if outcomes.len() > MAX_ROWS {
        return Err("Activity accepts at most 200 outcomes.");
    }
    let mut counts = [0; OUTCOMES.len()];
    for outcome in outcomes {
        let index = OUTCOMES
            .iter()
            .position(|known| known == outcome)
            .ok_or("Unknown Activity outcome.")?;
        counts[index] += 1;
    }
    let mut report = format!("Activity outcomes: {}", outcomes.len());
    for (name, count) in OUTCOMES.iter().zip(counts) {
        if count > 0 {
            write!(report, "\n{name}: {count}").unwrap();
        }
    }
    Ok(report)
}

fn utc(time: &str) -> bool {
    // Normal Activity exports use JS Date.toISOString(), with millisecond precision.
    let shape = b"0000-00-00T00:00:00.000Z";
    if time.len() != shape.len()
        || !shape.iter().zip(time.bytes()).all(|(&expected, c)| {
            if expected == b'0' {
                c.is_ascii_digit()
            } else {
                c == expected
            }
        })
    {
        return false;
    }
    let year = time[..4].parse::<u16>().unwrap();
    let days = match &time[5..7] {
        "02" if year.is_multiple_of(400)
            || (year.is_multiple_of(4) && !year.is_multiple_of(100)) =>
        {
            "29"
        }
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    let day = &time[8..10];
    day >= "01"
        && day <= days
        && &time[11..13] < "24"
        && &time[14..16] < "60"
        && &time[17..19] < "60"
}

fn csv(text: &str) -> Result<String, &'static str> {
    let mut lines = text.lines();
    if lines.next() != Some(HEADER) {
        return Err("Expected the header of a Parachute Activity CSV export.");
    }
    let mut outcomes = Vec::new();
    for row in lines {
        let mut fields = row.split(',');
        let [
            Some(time),
            Some(category),
            Some(action),
            Some(outcome),
            Some(reviewed),
            None,
        ] = std::array::from_fn(|_| fields.next())
        else {
            return Err("Expected five Activity CSV columns.");
        };
        if !utc(time)
            || !matches!(category, "Desktop" | "Browser" | "Workflow")
            || !matches!(reviewed, "true" | "false")
            || !matches!(
                action,
                "Draw a box"
                    | "Click"
                    | "Close"
                    | "Copy image"
                    | "Double-click"
                    | "Action group"
                    | "Point out"
                    | "Underline"
                    | "Move pointer"
                    | "Open"
                    | "Press keys"
                    | "Record screen"
                    | "Right-click"
                    | "Run workflow"
                    | "Scroll"
                    | "Choose option"
                    | "Type text"
                    | "Wait"
            )
        {
            return Err("Invalid Activity CSV row. No summary produced.");
        }
        if outcomes.len() == MAX_ROWS {
            return Err("Activity accepts at most 200 outcomes.");
        }
        outcomes.push(outcome);
    }
    summarize(&outcomes)
}

pub fn read_export() -> Result<String, &'static str> {
    let input = io::stdin();
    if input.is_terminal() {
        return Err("Redirect or pipe a Parachute Activity CSV export to standard input.");
    }
    let mut data = Vec::new();
    input
        .lock()
        .take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Could not read the Activity CSV stream.")?;
    if data.len() as u64 > MAX_BYTES {
        return Err("Activity input exceeds 64 KiB.");
    }
    csv(std::str::from_utf8(&data).map_err(|_| "Expected UTF-8 Activity CSV.")?)
}
