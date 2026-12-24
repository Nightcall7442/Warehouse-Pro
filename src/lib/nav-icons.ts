import {
  Activity, BarChart3, Calendar, Clipboard, ClipboardList, CreditCard, House, Landmark,
  LayoutDashboard, LayoutGrid, LifeBuoy, MapPin, Package, PlusCircle, RotateCcw, Scan,
  ScrollText, Settings, Shield, ShieldCheck, ShoppingBag, ShoppingCart, Store, Target,
  TrendingUp, Truck, User, Users, Wallet, Warehouse, WifiOff, Zap,
  Map as MapIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** Значки разделов по имени из src/const.ts — одни на меню, нижнюю панель и поиск. */
export const NAV_ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Store, Package, ClipboardList, Truck,
  Warehouse, BarChart3, Users, Settings, PlusCircle, MapPin,
  Calendar, WifiOff, Scan, Activity, TrendingUp, CreditCard, Zap, Wallet, LifeBuoy, Landmark, Shield, ShieldCheck,
  // «Возвраты» стояли в меню без значка: RotateCcw объявлен в const.ts, а сюда не попал.
  RotateCcw,
  // «Акт сверки» — тот же значок, что у блока акта в карточке магазина.
  ScrollText,
  // Группа «Продажи» (NAV_GROUPS).
  ShoppingCart,
  // Значки нижней панели — те же, что у вкладок мобилки (Feather: home,
  // shopping-bag, grid, clipboard, user, map, target); Lucide — его ветка.
  House, ShoppingBag, LayoutGrid, Clipboard, User, Map: MapIcon, Target,
};
