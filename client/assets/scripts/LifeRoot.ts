import { _decorator, Camera, Canvas, Color, Component, EditBox, Game, game, Graphics, ImageAsset,
  Label, Layers, Node, ResolutionPolicy, resources, Sprite, SpriteFrame, UITransform, view } from 'cc';
import { ApiError, http, Session } from './Session';
import type { Person, Timeline } from '../../../shared/protocol';

const { ccclass, property } = _decorator;
const ink = new Color(42, 72, 63), paper = new Color(255, 250, 235), teal = new Color(40, 92, 77);

function box(parent: Node, name: string, y: number, width: number, height: number, fill?: Color) {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  node.addComponent(UITransform).setContentSize(width, height);
  node.setPosition(0, y);
  if (fill) {
    const g = node.addComponent(Graphics);
    g.fillColor = fill;
    g.roundRect(-width / 2, -height / 2, width, height, 12);
    g.fill();
  }
  parent.addChild(node);
  return node;
}

function label(parent: Node, value: string, y: number, size = 32, height = 72, width = 556) {
  const text = box(parent, 'Text', y, width, height).addComponent(Label);
  text.overflow = Label.Overflow.SHRINK;
  text.fontSize = size;
  text.lineHeight = size + 14;
  text.color = ink;
  text.string = value;
  return text;
}

@ccclass('LifeRoot')
export class LifeRoot extends Component {
  @property apiBase = 'http://127.0.0.1:3210';
  private session!: Session;
  private page!: Node;
  private message!: Label;
  private busy = false;
  private watching = false;

  start() {
    view.setDesignResolutionSize(750, 1334, ResolutionPolicy.SHOW_ALL);
    const root = box(this.node, 'Canvas', 0, 750, 1334);
    root.active = false;
    root.setPosition(375, 667);
    const camera = box(root, 'Camera', 0, 750, 1334).addComponent(Camera);
    camera.node.setPosition(0, 0, 1000);
    camera.projection = Camera.ProjectionType.ORTHO;
    camera.orthoHeight = 667;
    camera.far = 2000;
    camera.visibility = Layers.Enum.UI_2D;
    camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = ink;
    root.addComponent(Canvas).cameraComponent = camera;
    root.active = true;
    const backdrop = box(root, 'Bookshop', 0, 2001, 1334).addComponent(Sprite);
    backdrop.sizeMode = Sprite.SizeMode.CUSTOM;
    resources.load('bookshop', ImageAsset, (error, asset) => {
      if (!error && backdrop.isValid) backdrop.spriteFrame = SpriteFrame.createWithImage(asset);
    });
    const sheet = box(root, 'Diary', 0, 658, 1024, paper);
    this.page = box(sheet, 'Page', 0, 630, 900);
    this.message = label(sheet, '', -459, 24);
    this.session = new Session(http(this.apiBase));
    game.on(Game.EVENT_SHOW, this.resume, this);
    this.refresh();
  }

  onDestroy() { game.off(Game.EVENT_SHOW, this.resume, this); }
  private resume() { if (this.watching) this.refresh(); }

  private reset(title: string) {
    this.watching = false;
    for (const child of [...this.page.children]) { child.removeFromParent(); child.destroy(); }
    this.message.string = '';
    label(this.page, title, 400, 44);
  }

  private button(text: string, y: number, command: () => void, width = 538, x = 0) {
    const node = box(this.page, 'Button', y, width, 84, teal);
    node.setPosition(x, y);
    label(node, text, 0, 30, 66, width - 24).color = paper;
    node.on(Node.EventType.TOUCH_END, () => { if (!this.busy) command(); });
  }

  private field(hint: string, y: number, initial = '', limit = 2000) {
    // EditBox adds its own Sprite and creates missing labels when activated.
    const background = box(this.page, 'InputBackground', y, 550, 136, new Color(236, 235, 215));
    const node = box(background, 'Input', 0, 520, 118);
    node.active = false;
    const edit = node.addComponent(EditBox);
    edit.textLabel = label(node, '', 0, 30, 118, 520);
    edit.placeholderLabel = label(node, hint, 0, 27, 118, 520);
    for (const text of [edit.textLabel, edit.placeholderLabel]) {
      text.node.getComponent(UITransform)!.setAnchorPoint(0, 1);
    }
    edit.placeholderLabel.color = new Color(105, 115, 102);
    edit.inputMode = EditBox.InputMode.ANY;
    edit.inputFlag = EditBox.InputFlag.DEFAULT;
    edit.maxLength = limit;
    edit.placeholder = hint;
    edit.string = initial;
    node.active = true;
    return edit;
  }

  private async run(task: () => Promise<unknown>, done: () => void = () => this.home()) {
    if (this.busy) return;
    this.busy = true;
    this.message.string = '稍等片刻…';
    try { await task(); if (this.isValid) done(); }
    catch (e) {
      if (!this.isValid) return;
      if (e instanceof ApiError && e.status === 409) this.retry();
      this.message.string = e instanceof Error ? e.message : '请稍后重试。';
    } finally { this.busy = false; }
  }

  private retry() {
    this.reset('如果也有后来');
    this.button('重新读取', 0, () => this.refresh());
  }

  private refresh() {
    if (this.busy) return;
    this.retry();
    void this.run(() => this.session.visit());
  }

  private home() {
    const state = this.session.state;
    if (!state) {
      this.reset('如果也有后来');
      label(this.page, '现在的你，是什么样的人？', 220);
      const intro = this.field('用一句话介绍自己', 72);
      const place = this.field('平日常去的地方（选填）', -100, '', 80);
      this.button('开始生活', -309, () => {
        if (!intro.string.trim()) { this.message.string = '写下一句自我介绍吧。'; return; }
        void this.run(() => this.session.start(intro.string.trim(), place.string.trim()));
      });
      return;
    }
    this.reset('今天的我');
    this.watching = true;
    label(this.page, state.needs_advance ? '上次的片段' : state.place || '此刻', 280, 26);
    label(this.page, state.scene?.body ?? '暂时还没有新的片段。', 133, 34, 188);
    if (state.needs_advance) this.button('重新读取', -30, () => this.refresh());
    this.button('说一句', -133, () => this.note());
    this.button('翻一翻', -239, () => this.history());
    this.button('人物档案', -345, () => this.profile());
  }

  private note() {
    this.reset('说一句');
    const note = this.field('今天发生了什么？', 205);
    const place = this.field('今天在哪里（选填）', 30, '', 80);
    this.button('记下这句', -190, () => {
      const value = place.string.trim(), text = note.string.trim();
      if (!text) { this.message.string = '写下一句近况吧。'; return; }
      void this.run(() => this.session.tell({ text, place: value ? { scope: 'today', value } : undefined }));
    });
    this.button('返回', -310, () => this.home());
  }

  private history(page?: Timeline, index = 0) {
    if (!page) {
      void this.run(async () => { this.history(await this.session.timeline()); }, () => {});
      return;
    }
    this.reset('翻一翻');
    const event = page.items[index];
    if (event) {
      label(this.page, `${event.source === 'told' ? '亲述' : '想象'} · ${new Date(event.happened_at).toLocaleDateString()}`, 255, 27);
      label(this.page, event.body, 40, 34, 318);
    }
    if (index) this.button('新一页', -190, () => this.history(page, index - 1), 250, -138);
    if (index + 1 < page.items.length || page.next_before) this.button('旧一页', -190, () => {
      if (index + 1 < page.items.length) return this.history(page, index + 1);
      void this.run(async () => {
        const more = await this.session.timeline(page.next_before!);
        this.history({ ...more, items: page.items.concat(more.items) }, index + 1);
      }, () => {});
    }, 250, 138);
    this.button('返回', -310, () => this.home());
  }

  private profile(index = 0) {
    const { profile, people } = this.session.state!;
    this.reset('人物档案');
    const text = this.field('关于我', 238, profile);
    this.button('保存我的介绍', 96, () => {
      if (!text.string.trim()) { this.message.string = '个人介绍不能为空。'; return; }
      void this.run(() => this.session.tell({ text: text.string.trim(), update_profile: true }));
    });
    if (people.length) {
      this.button(people[index].name, -43, () => this.person(people[index]), 350, -94);
      if (people.length > 1) this.button('下一位', -43, () => this.profile((index + 1) % people.length), 164, 187);
    }
    this.button('添加身边的人', -180, () => this.person());
    this.button('返回', -310, () => this.home());
  }

  private person(existing?: Person) {
    this.reset('身边的人');
    const name = this.field('称呼', 198, existing?.name, 80);
    const detail = this.field('关于这个人', 26, existing?.detail, 1000);
    this.button('保存', -185, () => {
      const person = { person_no: existing?.person_no, name: name.string.trim(), detail: detail.string.trim() };
      if (!person.name || !person.detail) { this.message.string = '请补充称呼和介绍。'; return; }
      void this.run(() => this.session.tell({ text: `${person.name}：${person.detail}`, person }), () => this.profile());
    });
    this.button('返回', -310, () => this.profile());
  }
}
