import { Module, type DynamicModule } from "@nestjs/common";
import { AuditLogService } from "./audit-log.service.js";
import { BranchExpensesController } from "./branch-expenses.controller.js";
import { BranchExpensesService } from "./branch-expenses.service.js";
import { ExpenseAttachmentsController } from "./expense-attachments.controller.js";
import { ExpenseAttachmentsService } from "./expense-attachments.service.js";
import { ExpenseCategoriesController } from "./expense-categories.controller.js";
import { ExpenseCategoriesService } from "./expense-categories.service.js";
import { MANAGER_PIN_OPTIONS, ManagerPinService } from "./manager-pin.service.js";
import { PermissionsService } from "./permissions.service.js";

/** P4-06: branch expenses — categories, the expense record itself, attachments and approval. Its own module (same split as WastageModule/PurchaseOrdersModule's siblings), providing its own copy of ManagerPinService. Requires DbModule.forRoot(...) and StorageModule.forRoot(...) to already be imported. */
@Module({})
export class ExpensesModule {
  static forRoot(): DynamicModule {
    return {
      module: ExpensesModule,
      controllers: [ExpenseCategoriesController, BranchExpensesController, ExpenseAttachmentsController],
      providers: [
        ExpenseCategoriesService,
        BranchExpensesService,
        ExpenseAttachmentsService,
        AuditLogService,
        PermissionsService,
        ManagerPinService,
        { provide: MANAGER_PIN_OPTIONS, useValue: {} },
      ],
      exports: [ExpenseCategoriesService, BranchExpensesService, ExpenseAttachmentsService],
    };
  }
}
