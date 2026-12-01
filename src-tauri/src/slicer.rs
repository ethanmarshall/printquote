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

/// Extra options from the app (layer height, infill, supports). Each must look like an option or a
/// plain value, so nothing unexpected reaches the slicer's command line.
pub fn validate_args(args: &[String]) -> Result<(), String> {
    for a in args {
        let ok = if let Some(opt) = a.strip_prefix("--") {
            !opt.is_empty() && opt.chars().all(|c| c.is_ascii_alphanumeric() || "_-=.%".contains(c))
        } else {
            !a.is_empty() && a.len() <= 32 && a.chars().all(|c| c.is_ascii_alphanumeric() || ".%-".contains(c))
        };
        if !ok {
            return Err(format!("Rejected slicer option {a:?}"));
        }
    }
    Ok(())
}

pub fn run(kind: &str, exe: &str, config: &str, stl: &[u8], extra: &[String]) -> Result<SlicerResult, String> {
    validate_args(extra)?;
    let exe_path = Path::new(exe);
    let file_name = exe_path
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("")
        .to_lowercase();
    // Guard: only run executables that look like the slicers this feature is for.
    if !(file_name.contains("prusa") || file_name.contains("orca") || file_name.contains("bambu") || file_name.contains("slicer")) {
        return Err("The program name must contain \"prusa\", \"orca\", \"bambu\" or \"slicer\".".into());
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
                cmd.args(extra);
                cmd.arg(&model);
            }
            // OrcaSlicer inherited Bambu Studio's command line, so both take the same options.
            "orcaslicer" | "bambustudio" => {
                cmd.arg("--slice").arg("1").arg("--arrange").arg("1").arg("--outputdir").arg(&dir);
                let parts: Vec<&str> = config.split(';').map(str::trim).filter(|s| !s.is_empty()).collect();
                if parts.len() >= 2 {
                    cmd.arg("--load-settings").arg(format!("{};{}", parts[0], parts[1]));
                }
                if parts.len() >= 3 {
                    cmd.arg("--load-filaments").arg(parts[2..].join(";"));
                }
                cmd.args(extra);
                cmd.arg("--export-3mf").arg(dir.join("sliced.gcode.3mf"));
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
        let text = match find_file(&dir, "gcode") {
            Some(gcode) => String::from_utf8_lossy(&std::fs::read(&gcode).map_err(|e| e.to_string())?).into_owned(),
            // Bambu Studio and OrcaSlicer may only write the G-code inside the sliced 3MF.
            None => {
                let mf = find_file(&dir, "3mf").ok_or("Slicer produced no G-code")?;
                gcode_from_3mf(&mf)?
            }
        };
        parse_gcode(&text).ok_or_else(|| "Could not find time and filament in the G-code comments".to_string())
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// First file with this extension in the folder or its subfolders.
fn find_file(dir: &Path, ext: &str) -> Option<PathBuf> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for p in std::fs::read_dir(&d).ok()?.filter_map(|e| e.ok().map(|e| e.path())) {
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case(ext)).unwrap_or(false) {
                return Some(p);
            }
        }
    }
    None
}

/// The plate G-code inside a sliced 3MF (Metadata/plate_1.gcode).
pub fn gcode_from_3mf(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Unreadable 3MF: {e}"))?;
    let name = (0..zip.len())
        .filter_map(|i| zip.by_index(i).ok().map(|f| f.name().to_string()))
        .find(|n| n.to_lowercase().ends_with(".gcode"))
        .ok_or("The sliced 3MF has no G-code")?;
    let mut text = String::new();
    zip.by_name(&name).map_err(|e| e.to_string())?.read_to_string(&mut text).map_err(|e| e.to_string())?;
    Ok(text)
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

/// Reads PrusaSlicer, OrcaSlicer and Bambu Studio summary comments. Grams can be 0 when the
/// profile has no filament density; the app then works them out from the filament length.
pub fn parse_gcode(text: &str) -> Option<SlicerResult> {
    let mut time = None;
    let mut grams: Option<f64> = None;
    let mut mm: Option<f64> = None;
    let positive = |v: Option<f64>| v.filter(|x| *x > 0.0);
    for line in text.lines().filter(|l| l.starts_with(';')) {
        let l = line.to_lowercase();
        if time.is_none() && l.contains("estimated printing time") && l.contains("normal mode") {
            time = parse_duration(value_after(&l));
        } else if l.contains("total estimated time") {
            // Orca / Bambu: "; model printing time: 1h 2m; total estimated time: 1h 5m 3s"
            if let Some(i) = l.find("total estimated time") {
                time = parse_duration(value_after(&l[i..]));
            }
        } else if l.contains("filament used [g]") || l.contains("total filament weight [g]") {
            // PrusaSlicer writes per-extruder "filament used [g]" and then "total filament used [g]".
            grams = positive(sum_values(value_after(&l))).or(grams);
        } else if l.contains("filament used [mm]") || l.contains("total filament length [mm]") {
            mm = positive(sum_values(value_after(&l))).or(mm);
        }
    }
    let time = time?;
    if grams.is_none() && mm.is_none() {
        return None;
    }
    Some(SlicerResult { time_hours: time, material_grams: grams.unwrap_or(0.0), filament_mm: mm.unwrap_or(0.0) })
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
    fn rejects_odd_options() {
        assert!(validate_args(&["--layer_height".into(), "0.2".into(), "--fill-density=15%".into()]).is_ok());
        assert!(validate_args(&["--post-process".into(), "rm -rf /".into()]).is_err());
        assert!(validate_args(&["--output=/etc/passwd".into()]).is_err());
    }

    #[test]
    fn reads_gcode_inside_a_3mf() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("pq-3mf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sliced.gcode.3mf");
        let mut zw = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        zw.start_file("Metadata/plate_1.gcode", zip::write::SimpleFileOptions::default()).unwrap();
        zw.write_all(b"; total estimated time: 2h 0m 0s\n; total filament weight [g] : 10.5\n").unwrap();
        zw.finish().unwrap();
        let r = parse_gcode(&gcode_from_3mf(&path).unwrap()).unwrap();
        assert!((r.time_hours - 2.0).abs() < 1e-9);
        assert!((r.material_grams - 10.5).abs() < 1e-9);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// End to end with a stand-in "slicer" script: arguments, output folder and parsing.
    #[cfg(unix)]
    #[test]
    fn runs_a_slicer_program() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("pq-fake-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("fake-orca-slicer");
        std::fs::write(
            &exe,
            "#!/bin/sh\nout=\"\"\nwhile [ $# -gt 0 ]; do\n  case \"$1\" in --outputdir) out=\"$2\"; shift;; --layer_height) lh=\"$2\"; shift;; esac\n  shift\ndone\n\
             [ \"$lh\" = \"0.16\" ] || exit 3\nprintf '; total estimated time: 1h 30m 0s\\n; total filament weight [g] : 12.25\\n; total filament length [mm] : 4100.5\\n' > \"$out/plate_1.gcode\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        let args = vec!["--layer_height".to_string(), "0.16".to_string()];
        let r = run("orcaslicer", exe.to_str().unwrap(), "", b"solid x\nendsolid x\n", &args).unwrap();
        assert_eq!(r, SlicerResult { time_hours: 1.5, material_grams: 12.25, filament_mm: 4100.5 });
        assert!(run("orcaslicer", exe.to_str().unwrap(), "", b"", &[]).is_err()); // script exits 3 without the override
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// With a real PrusaSlicer: PQ_PRUSASLICER=/usr/bin/prusa-slicer cargo test -- --ignored
    #[test]
    #[ignore]
    fn real_prusaslicer() {
        let exe = std::env::var("PQ_PRUSASLICER").expect("set PQ_PRUSASLICER");
        // 20 mm cube with proper normals, sitting on the bed near the middle.
        let v = [[0., 0., 0.], [20., 0., 0.], [20., 20., 0.], [0., 20., 0.], [0., 0., 20.], [20., 0., 20.], [20., 20., 20.], [0., 20., 20.]];
        let f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]];
        let mut stl = vec![0u8; 80];
        stl.extend_from_slice(&(f.len() as u32).to_le_bytes());
        for t in f {
            let p: Vec<[f32; 3]> = t.iter().map(|&i| [v[i][0] as f32 + 100.0, v[i][1] as f32 + 100.0, v[i][2] as f32]).collect();
            let (a, b) = ([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]]);
            let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            for c in n {
                stl.extend_from_slice(&(c / l).to_le_bytes());
            }
            for q in &p {
                for c in q {
                    stl.extend_from_slice(&c.to_le_bytes());
                }
            }
            stl.extend_from_slice(&[0, 0]);
        }
        let lo = run("prusaslicer", &exe, "", &stl, &["--fill-density=15%".into()]).unwrap();
        let hi = run("prusaslicer", &exe, "", &stl, &["--fill-density=80%".into(), "--layer-height=0.16".into()]).unwrap();
        println!("15%: {lo:?}  80% @0.16: {hi:?}");
        assert!(lo.filament_mm > 500.0 && lo.time_hours > 0.0);
        assert!(hi.filament_mm > lo.filament_mm && hi.time_hours > lo.time_hours);
    }

    #[test]
    fn prusaslicer_without_density_reports_length() {
        let g = "; filament used [mm] = 1374.42\n; filament used [g] = 0.00\n; total filament used [g] = 0.00\n; estimated printing time (normal mode) = 13m 3s\n";
        let r = parse_gcode(g).unwrap();
        assert_eq!(r.material_grams, 0.0);
        assert!((r.filament_mm - 1374.42).abs() < 1e-9);
    }

    #[test]
    fn missing_values() {
        assert!(parse_gcode("; nothing here\nG1 X0\n").is_none());
    }
}
