import { Injectable, OnModuleInit } from "@nestjs/common";
import { newEnforcer, newModelFromString, type Enforcer } from "casbin";
import { CASBIN_MODEL } from "./model";
import { DbBackedAdapter } from "./db-backed-adapter";

/**
 * Casbin 授权服务:进程内 Enforcer,鉴权判定 enforcer.enforce(用户id, 路由模板, 方法)。
 * 策略加载 = 自定义 Adapter(用户↔角色读 user_roles 表 + 代码声明的路径规则)。
 * 角色绑定变更后调用 reload() 即时生效(单实例;多实例需策略 watcher,未来事项)。
 */
@Injectable()
export class CasbinService implements OnModuleInit {
  private enforcer!: Enforcer;

  async onModuleInit(): Promise<void> {
    const model = newModelFromString(CASBIN_MODEL);
    this.enforcer = await newEnforcer(model, new DbBackedAdapter());
  }

  async enforce(userId: string, routePattern: string, method: string): Promise<boolean> {
    return this.enforcer.enforce(userId, routePattern, method);
  }

  /** 角色绑定的规则(角色管理详情页展示) */
  async rulesForRole(
    roleKey: string,
  ): Promise<Array<{ pattern: string; method: string; effect: "allow" | "deny" }>> {
    const policies = await this.enforcer.getFilteredPolicy(0, roleKey);
    // 行结构含 sub:[sub, obj, act, eft],解构时跳过 sub
    return policies.map(([, obj, act, eft]) => ({
      pattern: obj ?? "",
      method: act ?? "*",
      effect: (eft as "allow" | "deny") || "allow",
    }));
  }

  /** 角色绑定/用户角色变更后重载策略(策略量极小,全量加载即可) */
  async reload(): Promise<void> {
    await this.enforcer.loadPolicy();
  }
}
