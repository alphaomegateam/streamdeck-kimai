export interface KimaiCustomer { id: number; name: string; }
export interface KimaiProject { id: number; name: string; customer?: KimaiCustomer; visible?: boolean; }
export interface KimaiActivity { id: number; name: string; project?: number | null; visible?: boolean; }
export interface KimaiActiveTimesheet {
  id: number;
  begin: string;              // ISO 8601
  project: KimaiProject;      // expanded (has nested customer)
  activity: KimaiActivity;    // expanded
  description?: string | null;
}
/** Flattened, UI-friendly snapshot of the running timer. */
export interface ActiveTimerState {
  id: number;
  begin: string;
  customerName: string;
  projectName: string;
  activityName: string;
  projectId: number;
  activityId: number;
}
