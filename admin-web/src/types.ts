export type Role = 'System Administrator' | 'Pharmacist' | 'Assistant';
export type Severity = 'mild' | 'moderate' | 'severe';
export type StaffProfile = {
  id: number; fullName: string; email: string; employeeId: string; phone: string; department: string; role: Role; isActive: boolean;
  notificationSettings: { orderAlerts: boolean; lowStockAlerts: boolean; expiryAlerts: boolean };
  appearance: { theme: 'light' | 'dark' | 'system'; sidebarDensity: 'compact' | 'default' | 'relaxed' };
};
export type Finding = { kind: string; severity: Severity; medicines: string[]; message: string };
export type OrderItem = { id: number; medicineId: number | null; name: string; quantity: number; category: string; rx: boolean; unitPrice: number };
export type Order = {
  id: number; displayId: string; status: string; statusLabel: string; createdAt: string; pickupTime: string | null; holdUntil: string | null;
  patientId: string; patientName: string; patientEmail: string; patientPhone: string; allergies: string; rejectionReason: string; note: string; warnings: Finding[];
  totalAmount: number; prescriptionId: number | null; prescriptionNumber: string | null; prescriptionStatus: string | null; items: OrderItem[];
};
export type Dashboard = {
  summary: { medicines: number; lowStock: number; expiring: number; pending: number; preparing: number; ready: number; prescriptions: number; monthTotal: number };
  alerts: { id: number; name: string; stock: number; reorderLevel: number; expired: number; nextExpiry: string | null }[];
  days: { day: string; orders: number; prescriptions: number }[];
  top: { name: string; sold: number }[];
  waiting: Order[];
};
export type Medicine = {
  id: number; name: string; category: string; description: string; stock: number; expired: number; nextExpiry: string | null; rx: boolean; price: number; doseIntervalDays: number;
  ingredient: string; drugClass: string; understoodAs: { ingredient: string; drugClass: string }; packSize: string; maxPerOrder: number; reorderLevel: number; isActive: boolean; rules: number;
  status: 'in_stock' | 'low_stock' | 'out_of_stock';
};
export type Prescription = {
  id: number; trackingId: string; patientId: string; patientName: string; accountName: string; patientEmail: string; allergies: string; fileName: string; fileType: string; hasFile: boolean; patientSays: string;
  status: string; reviewNotes: string; reviewedAt: string | null; reviewedBy: string; doctorName: string; validUntil: string | null; createdAt: string;
};
export type Cover = { medicineId: number; name: string; allowed: number; used: number; left: number; directions: string };
export type Rule = { id: number; medicineAId: number; medicineAName: string; medicineBId: number; medicineBName: string; severity: Severity; clinicalDescription: string };
export type Notify = (message: string, tone?: 'success' | 'error') => void;
