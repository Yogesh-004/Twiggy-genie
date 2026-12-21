import type { OrderService } from '../domain/orders.js';

export class OrderSimulator {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly orderService: OrderService,
    private readonly intervalMs = 5000
  ) {}

  start(): void {
    if (this.timer) return;
    // Run immediately on startup to recover any missed transitions after restart.
    void this.orderService.advanceDueOrders().catch((err) => {
      console.error('OrderSimulator startup tick error:', err);
    });
    this.timer = setInterval(() => {
      void this.orderService.advanceDueOrders().catch((err) => {
        console.error('OrderSimulator tick error:', err);
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
