// Finder entry point for the cross-built preview. The signed DMG uses Relay.swift.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

func main() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	dir := filepath.Dir(exe)
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	root := filepath.Join(home, ".relay")
	cmd := exec.Command(filepath.Join(dir, "node"), filepath.Join(dir, "../Resources/runtime/dist/cli.js"), "dashboard", "--wizard", "--mode", "awake", "--open")
	cmd.Dir = home
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Env = []string{"HOME=" + home, "RELAY_HOME=" + root, "PATH=" + home + "/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"}
	for _, key := range []string{"USER", "LOGNAME", "TMPDIR", "LANG"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
	if err := cmd.Start(); err != nil {
		exec.Command("/usr/bin/osascript", "-e", `display alert "Relay could not start" message "Check that this app matches your Mac and that the entire app is installed in Applications."`).Run()
		return
	}
	cmd.Process.Release()
}
