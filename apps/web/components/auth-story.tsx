import { BrandLogo } from "./brand-logo";

export function AuthStory() {
  return (
    <aside className="auth-story">
      <BrandLogo wordmark variant="dark" />
      <div>
        <span className="eyebrow">LET YOUR STORY COME ALIVE</span>
        <h2>
          每个选择，
          <br />
          都掀起新的故事。
        </h2>
        <p>从一个灵感开始，创造属于你的互动世界。</p>
      </div>
      <ol>
        <li>
          <b>01</b>
          <span>
            构思世界<small>设定人物、场景与叙事基调</small>
          </span>
        </li>
        <li>
          <b>02</b>
          <span>
            编织分支<small>让每一次选择改变故事走向</small>
          </span>
        </li>
        <li>
          <b>03</b>
          <span>
            分享体验<small>发布你的作品，邀请观众进入故事</small>
          </span>
        </li>
      </ol>
    </aside>
  );
}
