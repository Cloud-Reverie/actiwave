import {
  ApiError,
  GENDER_VALUES,
  useMe,
  useUpdateMe,
  type Gender,
} from "@qianmu/api";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useToken } from "../lib/token";
import { tokenStore } from "../lib/token";

const GENDER_LABELS: Record<Gender, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不透露",
};

interface ProfileFormValues {
  nickname: string;
  gender: Gender;
}

export function MePage() {
  const token = useToken();
  const navigate = useNavigate();
  const { data: me, isLoading, isError } = useMe(!!token);
  const updateMe = useUpdateMe();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState<ProfileFormValues | null>(null);

  useEffect(() => {
    if (me && !form) setForm({ nickname: me.nickname, gender: me.gender });
  }, [me, form]);

  const logout = () => {
    tokenStore.clear();
    navigate("/login", { replace: true });
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setFormError(null);
    setSaved(false);
    try {
      await updateMe.mutateAsync({ nickname: form.nickname, gender: form.gender });
      setSaved(true);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "保存失败,请重试");
    }
  };

  let content: React.ReactNode;
  if (isLoading) {
    content = <p className="hint">加载中…</p>;
  } else if (isError || !me) {
    content = <p className="form-error">无法获取用户信息,请重新登录</p>;
  } else {
    content = (
      <>
        <dl className="profile-facts">
          <div>
            <dt>用户名</dt>
            <dd>{me.username}</dd>
          </div>
          <div>
            <dt>角色</dt>
            <dd>{me.roles.join(", ")}</dd>
          </div>
        </dl>

        {form && (
          <form onSubmit={save}>
            <label>
              昵称
              <input
                value={form.nickname}
                onChange={(e) => setForm({ ...form, nickname: e.target.value })}
              />
            </label>
            <label>
              性别
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value as Gender })}
              >
                {GENDER_VALUES.map((g) => (
                  <option key={g} value={g}>
                    {GENDER_LABELS[g]}
                  </option>
                ))}
              </select>
            </label>
            {formError && <p className="form-error">{formError}</p>}
            {saved && <p className="form-ok">已保存</p>}
            <button type="submit" disabled={updateMe.isPending}>
              {updateMe.isPending ? "保存中…" : "保存"}
            </button>
          </form>
        )}

        <button className="ghost" onClick={logout}>
          退出登录
        </button>
      </>
    );
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <h1>我的账号</h1>
        {content}
      </div>
    </main>
  );
}
