use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SlicerResult {
    pub time_hours: f64,
    pub material_grams: f64,
    pub filament_mm: f64,
}

const TIMEOUT: Duration = Duration::from_secs(600);

pub fn run(kind: &str, exe: &str, config: &str, stl: &[u8]) -> Result<SlicerResult, String> {
    let exe_path = Path::new(exe);
    let file_name = exe_path
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("")
        .to_lowercase();
    // Guard: only run executables that look like the slicers this feature is for.
    if !(file_name.contains("prusa") || file_name.contains("orca") || file_name.contains("slicer")) {
        return Err("The executable name must contain \"prusa\", \"orca\" or \"slicer\".".into());
    }
    if !exe_path.exists() {
        return Err(format!("Slicer not found at {exe}"));
    }

    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("printquote-{stamp}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let result = (|| {
        let model = dir.join("model.stl");
        std::fs::write(&model, stl).map_err(|e| e.to_string())?;
        let mut cmd = Command::new(exe_path);
        let out_gcode = dir.join("model.gcode");
        match kind {
            "prusaslicer" => {
                cmd.arg("--export-gcode").arg("--output").arg(&out_gcode);
                if !config.trim().is_empty() {
                    cmd.arg("--load").arg(config.trim());
                }
                cmd.arg(&model);
            }
            "orcaslicer" => {
                cmd.arg("--slice").arg("0").arg("--outputdir").arg(&dir);
                let parts: Vec<&str> = config.split(';').map(str::trim).filter(|s| !s.is_empty()).collect();
                if parts.len() >= 2 {
                    cmd.arg("--load-settings").arg(format!("{};{}", parts[0], parts[1]));
                }
                if parts.len() >= 3 {
                    cmd.arg("--load-filaments").arg(parts[2..].join(";"));
                }
                cmd.arg(&model);
            }
            other => return Err(format!("Unknown slicer kind {other}")),
        }
        cmd.stdout(Stdio::null()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn().map_err(|e| format!("Could not start slicer: {e}"))?;
        let start = Instant::now();
        loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                if !status.success() {
                    let mut err = String::new();
                    if let Some(mut s) = child.stderr.take() {
                        use std::io::Read;
                        let _ = s.read_to_string(&mut err);
                    }
                    let tail: String = err.lines().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" ");
                    return Err(format!("Slicer exited with {status}. {tail}"));
                }
                break;
            }
            if start.elapsed() > TIMEOUT {
                let _ = child.kill();
                return Err("Slicer timed out".into());
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        let gcode = find_gcode(&dir).ok_or("Slicer produced no G-code")?;
        let text = std::fs::read_to_string(&gcode).map_err(|e| e.to_string())?;
        parse_gcode(&text).ok_or_else(|| "Could not find time and filament in the G-code comments".to_string())
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

fn find_gcode(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .find(|p| p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("gcode")).unwrap_or(false))
}

/// "1d 2h 3m 4s" -> hours
pub fn parse_duration(s: &str) -> Option<f64> {
    let mut total = 0.0;
    let mut num = String::new();
    let mut seen = false;
    for ch in s.chars() {
        if ch.is_ascii_digit() || ch == '.' {
            num.push(ch);
        } else if !num.is_empty() {
            let v: f64 = num.parse().ok()?;
            num.clear();
            let mult = match ch {
                'd' => 24.0,
                'h' => 1.0,
                'm' => 1.0 / 60.0,
                's' => 1.0 / 3600.0,
                _ => continue,
            };
            total += v * mult;
            seen = true;
        }
    }
    seen.then_some(total)
}

fn sum_values(s: &str) -> Option<f64> {
    let vals: Vec<f64> = s.split(',').filter_map(|v| v.trim().parse::<f64>().ok()).collect();
    (!vals.is_empty()).then(|| vals.iter().sum())
}

fn value_after(line: &str) -> &str {
    match line.find(|c| c == '=' || c == ':') {
        Some(i) => &line[i + 1..],
        None => "",
    }
}

/// Reads PrusaSlicer and OrcaSlicer summary comments.
pub fn parse_gcode(text: &str) -> Option<SlicerResult> {
    let mut time = None;
    let mut grams = None;
    let mut mm = None;
    for line in text.lines().filter(|l| l.starts_with(';')) {
        let l = line.to_lowercase();
        if time.is_none() && l.contains("estimated printing time") && l.contains("normal mode") {
            time = parse_duration(value_after(&l));
        } else if l.contains("total estimated time") {
            // Orca: "; model printing time: 1h 2m; total estimated time: 1h 5m 3s"
            if let Some(i) = l.find("total estimated time") {
                time = parse_duration(value_after(&l[i..]));
            }
        } else if grams.is_none() && (l.contains("filament used [g]") || l.contains("total filament weight [g]")) {
            grams = sum_values(value_after(&l));
        } else if mm.is_none() && (l.contains("filament used [mm]") || l.contains("total filament length [mm]")) {
            mm = sum_values(value_after(&l));
        }
    }
    Some(SlicerResult { time_hours: time?, material_grams: grams?, filament_mm: mm.unwrap_or(0.0) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prusaslicer() {
        let g = "; filament used [mm] = 1234.56\n; filament used [g] = 3.72\n; estimated printing time (normal mode) = 1h 2m 30s\n";
        let r = parse_gcode(g).unwrap();
        assert!((r.time_hours - (1.0 + 2.0 / 60.0 + 30.0 / 3600.0)).abs() < 1e-9);
        assert!((r.material_grams - 3.72).abs() < 1e-9);
        assert!((r.filament_mm - 1234.56).abs() < 1e-9);
    }

    #[test]
    fn parses_orcaslicer_multi_extruder() {
        let g = "; model printing time: 50m 2s; total estimated time: 1d 1h 3m 0s\n; total filament weight [g] : 2.50,1.25\n; total filament length [mm] : 800.0,400.0\n";
        let r = parse_gcode(g).unwrap();
        assert!((r.time_hours - 25.05).abs() < 1e-9);
        assert!((r.material_grams - 3.75).abs() < 1e-9);
        assert!((r.filament_mm - 1200.0).abs() < 1e-9);
    }

    #[test]
    fn missing_values() {
        assert!(parse_gcode("; nothing here\nG1 X0\n").is_none());
    }
}
