---
name: start-oms
description: 启动、停止或重启 PCB 接单系统（PCB 订单管理系统，后端连同前端，http://localhost:8000）。用户说"启动接单系统""开启接单系统""把订单系统跑起来""重启接单系统""停止接单系统""start OMS"或类似的话时使用。
---

# 接单系统的启动与停止

入口是项目根目录的 `start.bat`，和用户双击它完全一样。

## 启动

1. 先看是否已在运行：

   ```bash
   curl -s -f -m 3 http://127.0.0.1:8000/api/health
   ```

   有返回就是已在运行，告诉用户地址即可，不要再启动一次。

2. 没有运行：用资源管理器拉起脚本，这样服务窗口不挂在当前会话上，会话结束后继续运行。

   ```bash
   explorer.exe "D:\BaiduSyncdisk\selfgame\01claude\start.bat"
   ```

   `explorer.exe` 自己的退出码是 1，属正常，是否启动成功以健康检查为准。

3. 等健康检查通过（前端需要重建时可能要二三十秒），再确认首页返回 200，然后告诉用户访问地址。

## 停止和重启

只有用户明确要求时才停。服务在标题为"PCB Order System - server"的命令行窗口里，关闭那个窗口就停止。重启就是先停再启动。

## 约束

- 正式数据在 `D:\pcb-oms-data`。启动前后的检查只看健康接口、进程和监听端口，不读取用户和订单记录，不读 `backend/.env` 里的 `ADMIN_INIT_PASSWORD`。
- `start.bat` 只能是 ASCII 字符、CRLF 换行。里面一旦出现中文等非 ASCII 字符，换行被改成 LF 后 cmd 就会执行乱码命令。改完用 `file start.bat` 确认仍是 "ASCII text ... with CRLF line terminators"。
- 端口取自 `backend\.env` 的 `PORT`，默认 8000。
