import { NextFunction, Request, Response, Router } from 'express';
import { AuthMiddleware } from '../middleware/authMiddleware';
import { ReservationService } from '../service/reservationService';
import { HttpError } from '../types';
import { parseId } from '../util/parseId';
import {parseObjectBody} from '../util/parseObjectBody';

export class ReservationController {
  public readonly router: Router;

  constructor(
    private readonly reservationService: ReservationService,
    private readonly authMiddleware: AuthMiddleware
  ) {
    this.router = Router();
    this.registerRoutes();
  }

  private registerRoutes(): void {
    const { authenticate, requireRole} = this.authMiddleware;
    const requireUser = [authenticate, requireRole('USER')]

    this.router.post('/reservations', ...requireUser, this.createReservation);
    this.router.get('/reservations/my', ...requireUser, this.getMyReservations);
    this.router.post('/reservations/:reservationId/confirm', ...requireUser, this.confirmReservation);
    this.router.post('/reservations/:reservationId/cancel', ...requireUser, this.cancelReservation);

    this.router.get('/reservations/:reservationId', authenticate, this.getReservationDetails);
  }


  private createReservation = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const body = parseObjectBody(req.body);
      const eventId = Number(body.eventId);
      const quantity = Number(body.quantity);
      if (!Number.isInteger(eventId) || eventId <= 0) {
        throw new HttpError(400, 'Valid eventId is required');
      }

      const reservation = await this.reservationService.createReservation(
        req.user!.userId,
        eventId,
        quantity
      );
      res.status(201).json(reservation);
    } catch (err) {
      next(err);
    }
  };

  private getMyReservations = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const reservations = await this.reservationService.getUserReservations(req.user!.userId);
      res.json(reservations);
    } catch (err) {
      next(err);
    }
  };

  private getReservationDetails = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const reservationId = parseId(req.params.reservationId, 'reservationId');
      const details = await this.reservationService.getReservationDetails(
        reservationId,
        req.user!.userId
      );
      res.json(details);
    } catch (err) {
      next(err);
    }
  };

  private confirmReservation = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const reservationId = parseId(req.params.reservationId, 'reservationId');
      const result = await this.reservationService.confirmReservation(
        reservationId,
        req.user!.userId
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  private cancelReservation = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const reservationId = parseId(req.params.reservationId, 'reservationId');
      const reservation = await this.reservationService.cancelReservation(
        reservationId,
        req.user!.userId
      );
      res.json(reservation);
    } catch (err) {
      next(err);
    }
  };
}