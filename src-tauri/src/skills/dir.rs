//! Each lookup is a single component under an open directory. Check the opened object's identity,
//! owner and type before using it. NONBLOCK also keeps a concurrently substituted FIFO from hanging.
use super::*;
use rustix::fs::{self, AtFlags, FileType, Mode, OFlags, RenameFlags};
use std::{
    fs::File,
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};

pub(super) fn io(code: &str) -> impl FnOnce(std::io::Error) -> Vec<Reason> + '_ {
    move |_| vec![reason("io", code)]
}
fn os(e: rustix::io::Errno, p: &str) -> Vec<Reason> {
    vec![reason(
        match e {
            rustix::io::Errno::NOENT => "missing",
            rustix::io::Errno::LOOP => "symlink",
            rustix::io::Errno::EXIST => "exists",
            _ => "io",
        },
        p,
    )]
}
fn uid() -> u32 {
    unsafe { libc::geteuid() }
}
/// The UUID is a volume attribute. Ask on the open object so a concurrent
/// rename or mount-point change cannot supply the UUID of a different object.
pub(super) fn copy_id(file: &File, name: &str) -> Result<String> {
    use std::{os::fd::AsRawFd, time::SystemTime};
    let mut attrs = libc::attrlist {
        bitmapcount: libc::ATTR_BIT_MAP_COUNT,
        reserved: 0,
        commonattr: 0,
        volattr: libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    #[repr(C)]
    struct Volume {
        length: u32,
        uuid: [u8; 16],
    }
    let mut volume = Volume {
        length: 0,
        uuid: [0; 16],
    };
    // The returned attribute buffer starts with its byte count and one uuid_t.
    let size = std::mem::size_of::<Volume>();
    let rc = unsafe {
        libc::fgetattrlist(
            file.as_raw_fd(),
            (&raw mut attrs).cast(),
            (&raw mut volume).cast(),
            size,
            0,
        )
    };
    if rc != 0 || volume.length as usize != size || volume.uuid == [0; 16] {
        return fail("io", name);
    }
    let meta = file.metadata().map_err(io(name))?;
    let created = meta
        .created()
        .map_err(io(name))?
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(|_| vec![reason("io", name)])?;
    Ok(format!(
        "{}:{}:{}",
        uuid::Uuid::from_bytes(volume.uuid),
        meta.ino(),
        created.as_nanos()
    ))
}
pub(super) fn root(home: &Path, create: bool) -> Result<File> {
    if !home.is_absolute() || home.parent().is_none() {
        return fail("home", "HOME");
    }
    let mut dir = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(home)
        .map_err(|_| vec![reason("home", "HOME")])?;
    if dir.metadata().map_err(io("HOME"))?.uid() != uid() {
        return fail("owner", "HOME");
    }
    for name in [".aphrodite", "skills"] {
        if create {
            mkdir(&dir, name, true)?;
        }
        dir = open(&dir, name, true)?;
    }
    Ok(dir)
}
pub(super) fn mkdir(dir: &File, name: &str, existing: bool) -> Result<()> {
    match fs::mkdirat(dir, name, Mode::from_raw_mode(0o700)) {
        Ok(()) => sync(dir),
        Err(rustix::io::Errno::EXIST) if existing => Ok(()),
        Err(e) => Err(os(e, name)),
    }
}
pub(super) fn kind(dir: &File, name: &str) -> Result<FileType> {
    let stat = fs::statat(dir, name, AtFlags::SYMLINK_NOFOLLOW).map_err(|e| os(e, name))?;
    let kind = FileType::from_raw_mode(stat.st_mode);
    if stat.st_uid != uid() {
        return fail("owner", name);
    }
    if kind == FileType::Symlink {
        return fail("symlink", name);
    }
    Ok(kind)
}
pub(super) fn open(dir: &File, name: &str, directory: bool) -> Result<File> {
    let expected = if directory {
        FileType::Directory
    } else {
        FileType::RegularFile
    };
    if kind(dir, name)? != expected {
        return fail("file_type", name);
    }
    let mut flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
    if directory {
        flags |= OFlags::DIRECTORY;
    }
    let fd: File = fs::openat(dir, name, flags, Mode::empty())
        .map_err(|e| os(e, name))?
        .into();
    let meta = fd.metadata().map_err(io(name))?;
    if meta.uid() != uid() {
        return fail("owner", name);
    }
    if !(meta.is_dir() && directory || meta.is_file() && !directory) {
        return fail("file_type", name);
    }
    Ok(fd)
}
#[cfg(test)]
type WriteHook = Box<dyn FnMut(&File, &str, &mut File, &[u8]) -> Option<Result<()>>>;

#[cfg(test)]
thread_local! {
    static WRITE_HOOK: std::cell::RefCell<Option<WriteHook>> = std::cell::RefCell::new(None);
}

#[cfg(test)]
pub(super) fn with_write_hook<T>(
    hook: impl FnMut(&File, &str, &mut File, &[u8]) -> Option<Result<()>> + 'static,
    run: impl FnOnce() -> T,
) -> T {
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            WRITE_HOOK.with(|h| *h.borrow_mut() = None);
        }
    }
    WRITE_HOOK.with(|h| *h.borrow_mut() = Some(Box::new(hook)));
    let _guard = Guard;
    run()
}

pub(super) fn write(dir: &File, name: &str, bytes: &[u8]) -> Result<File> {
    let flags = OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let mut fd: File = fs::openat(dir, name, flags, Mode::from_raw_mode(0o600))
        .map_err(|e| os(e, name))?
        .into();
    let result = (|| -> Result<()> {
        #[cfg(test)]
        {
            let mut hook = WRITE_HOOK.with(|h| h.borrow_mut().take());
            if let Some(mut f) = hook.take() {
                let res = f(dir, name, &mut fd, bytes);
                WRITE_HOOK.with(|h| *h.borrow_mut() = Some(f));
                if let Some(res) = res {
                    return res;
                }
            }
        }
        fd.write_all(bytes).map_err(io(name))?;
        sync(&fd)
    })();
    if let Err(err) = result {
        if let Ok(id) = copy_id(&fd, name) {
            let _ = unlink_same(dir, name, false, &id);
        }
        return Err(err);
    }
    Ok(fd)
}
pub(super) fn read(dir: &File, name: &str, limit: usize) -> Result<Vec<u8>> {
    let fd = open(dir, name, false)?;
    read_file(&fd, name, limit)
}
pub(super) fn read_file(fd: &File, name: &str, limit: usize) -> Result<Vec<u8>> {
    if fd.metadata().map_err(io(name))?.len() > limit as u64 {
        return fail("file_limit", name);
    }
    let mut bytes = Vec::new();
    fd.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(io(name))?;
    if bytes.len() > limit {
        return fail("file_limit", name);
    }
    Ok(bytes)
}
pub(super) fn sync(fd: &File) -> Result<()> {
    fd.sync_all().map_err(io("fsync"))
}
pub(super) fn names(fd: &File, limit: usize) -> Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::Dir::read_from(fd).map_err(|e| os(e, "."))? {
        let e = entry.map_err(|e| os(e, "."))?;
        let name = e
            .file_name()
            .to_str()
            .map_err(|_| vec![reason("path", "(non-UTF-8)")])?;
        if name == "." || name == ".." {
            continue;
        }
        if names.len() == limit {
            return fail("skill_limit", ".");
        }
        names.push(name.into());
    }
    names.sort();
    Ok(names)
}
pub(super) fn rename(dir: &File, from: &str, to: &str, exclusive: bool) -> Result<()> {
    if exclusive {
        rename_exclusive(dir, from, dir, to)
    } else {
        fs::renameat(dir, from, dir, to).map_err(|e| os(e, to))
    }
}
pub(super) fn rename_exclusive(src: &File, from: &str, dest: &File, to: &str) -> Result<()> {
    fs::renameat_with(src, from, dest, to, RenameFlags::NOREPLACE).map_err(|e| os(e, to))
}
pub(super) fn unlink(dir: &File, name: &str, directory: bool) -> Result<()> {
    fs::unlinkat(
        dir,
        name,
        if directory {
            AtFlags::REMOVEDIR
        } else {
            AtFlags::empty()
        },
    )
    .map_err(|e| os(e, name))
}
pub(super) fn unlink_same(root: &File, name: &str, directory: bool, expected: &str) -> Result<()> {
    let current = open(root, name, directory)?;
    if copy_id(&current, name)? != expected {
        return fail("stage_unverified", name);
    }
    unlink(root, name, directory)
}
pub(super) fn parent(dir: &File, path: &str, create: bool) -> Result<File> {
    let mut current = dir.try_clone().map_err(io(path))?;
    if let Some((prefix, _)) = path.rsplit_once('/') {
        for part in prefix.split('/') {
            if create {
                mkdir(&current, part, true)?;
            }
            current = open(&current, part, true)?;
        }
    }
    Ok(current)
}
