# Client · 客户端

负责 `client/assets/` 及任务指定的 `client/preview/`。以 [Session](../client/assets/scripts/Session.ts) 对接协议；运行时只呈现服务端已确认的生活状态，动画结束不写事件。

- 修改场景前确认唯一写入者。保留资源 UUID，场景和元数据一起检查，不提交 Creator 生成缓存。
- 浏览器联调页不能替代正式客户端，也不要把仅浏览器可用的实现带入公共逻辑。
- 按 [Creator 预览](../skills/cocos-preview/SKILL.md)交付实测平台、截图、交互步骤和未测平台。
