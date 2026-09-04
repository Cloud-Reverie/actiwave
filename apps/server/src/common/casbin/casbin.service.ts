import { Injectable, OnModuleInit } from "@nestjs/common";
import { newEnforcer, newModelFromString, type Enforcer } from "casbin";
import { CASBIN_MODEL } from "./model";
import { DbBackedAdapter } from "./db-backed-adapter";

/**
 * Casbin 授权服务:进程内 Enforcer,鉴权判定 enforcer.enforce(用户id, 路由模板, 方法)。
 * 策略加载 = 自定义 Adapter(用户↔角色读 user_roles 表,路径规则读 casbin_rule 表,
 * 角色层级按 role-hierarchy.ts 代码声明注入)。
 * 角色绑定/规则变更后调用 reload() 即时生效(单实例;多实例需策略 watcher,未来事项)。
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

  /** 角色绑定/用户角色变更后重载策略(策略量极小,全量加载即可) */
  async reload(): Promise<void> {
    await this.enforcer.loadPolicy();
  }

  /** 角色的直接上级(角色层级 g 链,ADR-009;空 = 无继承) */
  async parentRolesOf(roleKey: string): Promise<string[]> {
    return this.enforcer.getRolesForUser(roleKey);
  }

  /** 角色的全部上级(含间接,自近及远),供「有效规则」展示 */
  async ancestorRolesOf(roleKey: string): Promise<string[]> {
    return this.enforcer.getImplicitRolesForUser(roleKey);
  }
}
