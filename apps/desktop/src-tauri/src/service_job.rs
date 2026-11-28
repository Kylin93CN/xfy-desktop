use std::{io, process::Child};

#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{HANDLE, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, THREADENTRY32, TH32CS_SNAPTHREAD},
        JobObjects::{AssignProcessToJobObject, CreateJobObjectW, SetInformationJobObject, QueryInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JobObjectExtendedLimitInformation, JobObjectBasicAccountingInformation, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE},
        Threading::{OpenThread, ResumeThread, GetProcessIdOfThread, THREAD_SUSPEND_RESUME, THREAD_QUERY_LIMITED_INFORMATION},
    },
};

#[cfg(windows)]
pub struct ServiceJob(OwnedHandle);
#[cfg(not(windows))]
pub struct ServiceJob;

#[cfg(windows)]
fn own(handle:HANDLE)->io::Result<OwnedHandle> {
    if handle.is_null() || handle==INVALID_HANDLE_VALUE {return Err(io::Error::last_os_error());}
    Ok(unsafe {OwnedHandle::from_raw_handle(handle)})
}

impl ServiceJob {
    pub fn new()->io::Result<Self> {
        #[cfg(windows)] unsafe {
            let handle=own(CreateJobObjectW(std::ptr::null(),std::ptr::null()))?;
            let mut limits:JOBOBJECT_EXTENDED_LIMIT_INFORMATION=std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(handle.as_raw_handle(),JobObjectExtendedLimitInformation,&limits as *const _ as *const _,std::mem::size_of_val(&limits) as u32)==0 {return Err(io::Error::last_os_error());}
            Ok(Self(handle))
        }
        #[cfg(not(windows))] {Ok(Self)}
    }

    pub fn attach_and_resume(&self,child:&Child)->io::Result<()> {
        #[cfg(windows)] unsafe {
            if AssignProcessToJobObject(self.0.as_raw_handle(),child.as_raw_handle())==0 {return Err(io::Error::last_os_error());}
            let snapshot=own(CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD,0))?;
            let mut entry:THREADENTRY32=std::mem::zeroed();
            entry.dwSize=std::mem::size_of_val(&entry) as u32;
            let mut found=Thread32First(snapshot.as_raw_handle(),&mut entry);
            while found!=0 {
                if entry.th32OwnerProcessID==child.id() {
                    let thread=own(OpenThread(THREAD_SUSPEND_RESUME|THREAD_QUERY_LIMITED_INFORMATION,0,entry.th32ThreadID))?;
                    if GetProcessIdOfThread(thread.as_raw_handle())!=child.id() {return Err(io::Error::other("Thread owner changed"));}
                    if ResumeThread(thread.as_raw_handle())==u32::MAX {return Err(io::Error::last_os_error());}
                    return Ok(());
                }
                found=Thread32Next(snapshot.as_raw_handle(),&mut entry);
            }
            Err(io::Error::other("Suspended service thread not found"))
        }
        #[cfg(not(windows))] {let _=child;Ok(())}
    }

    pub fn contains(&self,pid:u32)->io::Result<bool> {
        #[cfg(windows)] unsafe {
            use windows_sys::Win32::System::{Threading::{OpenProcess,PROCESS_QUERY_LIMITED_INFORMATION},JobObjects::IsProcessInJob};
            let process=own(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,0,pid))?;
            let mut inside=0;
            if IsProcessInJob(process.as_raw_handle(),self.0.as_raw_handle(),&mut inside)==0{return Err(io::Error::last_os_error());}
            Ok(inside!=0)
        }
        #[cfg(not(windows))] {let _=pid;Ok(false)}
    }

    pub fn active(&self)->io::Result<u32> {
        #[cfg(windows)] unsafe {
            let mut info:JOBOBJECT_BASIC_ACCOUNTING_INFORMATION=std::mem::zeroed();
            if QueryInformationJobObject(self.0.as_raw_handle(),JobObjectBasicAccountingInformation,&mut info as *mut _ as *mut _,std::mem::size_of_val(&info) as u32,std::ptr::null_mut())==0 {return Err(io::Error::last_os_error());}
            Ok(info.ActiveProcesses)
        }
        #[cfg(not(windows))] {Ok(0)}
    }

    pub fn terminate(&self)->io::Result<()> {
        #[cfg(windows)] unsafe {
            if TerminateJobObject(self.0.as_raw_handle(),1)==0 {return Err(io::Error::last_os_error());}
            Ok(())
        }
        #[cfg(not(windows))] {Err(io::Error::other("Force exit is supported only for an owned Windows job"))}
    }
}

#[cfg(all(test,windows))]
mod tests {
    use super::*;
    use std::{os::windows::process::CommandExt,process::Command,time::{Duration,Instant}};
    fn sleeper()->Child {
        Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","Start-Sleep -Seconds 20"])
            .creation_flags(0x08000000|0x00000004).spawn().unwrap()
    }
    #[test]
    fn private_job_contains_only_its_suspended_child() {
        let job=ServiceJob::new().unwrap();assert_eq!(job.active().unwrap(),0);
        let mut owned=sleeper();job.attach_and_resume(&owned).unwrap();assert!(job.contains(owned.id()).unwrap());
        let unrelated=ServiceJob::new().unwrap();let mut other=sleeper();unrelated.attach_and_resume(&other).unwrap();
        assert!(!job.contains(other.id()).unwrap());
        let result=job.terminate();
        let deadline=Instant::now()+Duration::from_secs(3);
        // Job accounting can reach zero before the process handle becomes signaled.
        while (job.active().unwrap()>0 || owned.try_wait().unwrap().is_none()) && Instant::now()<deadline {std::thread::sleep(Duration::from_millis(20));}
        let owned_exited=owned.try_wait().unwrap().is_some();
        let other_alive=other.try_wait().unwrap().is_none();
        unrelated.terminate().unwrap();owned.wait().unwrap();other.wait().unwrap();
        result.unwrap();assert!(owned_exited);assert!(other_alive);assert_eq!(job.active().unwrap(),0);
    }
}
