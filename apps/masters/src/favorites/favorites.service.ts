import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TechniquesService } from '../techniques/techniques.service';

@Injectable()
export class FavoritesService {
  constructor(
    private prisma: PrismaService,
    private techniquesService: TechniquesService,
  ) {}

  /** Just the ids, so list pages can mark which cards are already saved. */
  async getFavoriteIds(userId: string) {
    const [masters, techniques] = await Promise.all([
      this.prisma.favoriteMaster.findMany({
        where: { userId },
        select: { masterId: true },
      }),
      this.prisma.favoriteTechnique.findMany({
        where: { userId },
        select: { techniqueId: true },
      }),
    ]);
    return {
      masterIds: masters.map((f) => f.masterId),
      techniqueIds: techniques.map((f) => f.techniqueId),
    };
  }

  /** Saved masters and techniques with what their cards show, newest first. */
  async getFavorites(userId: string) {
    const [masterFavs, techniqueFavs] = await Promise.all([
      this.prisma.favoriteMaster.findMany({
        // Blocked accounts disappear from the list (the row stays, so
        // they come back if unblocked).
        where: { userId, master: { isBlocked: false } },
        orderBy: { createdAt: 'desc' },
        select: {
          master: {
            select: {
              id: true,
              name: true,
              avatarUrl: true,
              verifiedAt: true,
              userInfo: {
                select: {
                  skills: true,
                  regionId: true,
                  cityId: true,
                  additionalLocations: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.favoriteTechnique.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
          technique: {
            include: {
              owner: { select: { id: true, name: true, avatarUrl: true } },
            },
          },
        },
      }),
    ]);

    const masters = masterFavs.map((f) => f.master);
    const techniques = techniqueFavs.map((f) => f.technique);

    const [masterRatings, techniqueRatings] = await Promise.all([
      this.getMasterRatingMap(masters.map((m) => m.id)),
      this.techniquesService.getRatingMap(techniques),
    ]);

    return {
      masters: masters.map((m) => ({
        ...m,
        rating: masterRatings.get(m.id)?.rating ?? 0,
        reviewsCount: masterRatings.get(m.id)?.reviewsCount ?? 0,
      })),
      techniques: techniques.map((t) => ({
        ...t,
        rating: techniqueRatings.get(t.id)?.rating ?? 0,
        reviewsCount: techniqueRatings.get(t.id)?.reviewsCount ?? 0,
      })),
    };
  }

  async addMaster(userId: string, masterId: string) {
    if (userId === masterId) return { error: 'favorite_self' };
    const master = await this.prisma.user.findFirst({
      where: { id: masterId, isBlocked: false, roles: { has: 'MASTER' } },
      select: { id: true },
    });
    if (!master) return { error: 'Master not found' };

    // upsert makes a repeated "add" (double click, two tabs) a no-op.
    await this.prisma.favoriteMaster.upsert({
      where: { userId_masterId: { userId, masterId } },
      create: { userId, masterId },
      update: {},
    });
    return { success: true };
  }

  async removeMaster(userId: string, masterId: string) {
    await this.prisma.favoriteMaster.deleteMany({
      where: { userId, masterId },
    });
    return { success: true };
  }

  async addTechnique(userId: string, techniqueId: string) {
    const technique = await this.prisma.technique.findUnique({
      where: { id: techniqueId },
      select: { ownerId: true },
    });
    if (!technique) return { error: 'Technique not found' };
    if (technique.ownerId === userId) return { error: 'favorite_self' };

    await this.prisma.favoriteTechnique.upsert({
      where: { userId_techniqueId: { userId, techniqueId } },
      create: { userId, techniqueId },
      update: {},
    });
    return { success: true };
  }

  async removeTechnique(userId: string, techniqueId: string) {
    await this.prisma.favoriteTechnique.deleteMany({
      where: { userId, techniqueId },
    });
    return { success: true };
  }

  private async getMasterRatingMap(masterIds: string[]) {
    const map = new Map<string, { rating: number; reviewsCount: number }>();
    if (masterIds.length === 0) return map;
    const grouped = await this.prisma.review.groupBy({
      by: ['targetId'],
      where: { targetId: { in: masterIds } },
      _avg: { rating: true },
      _count: { rating: true },
    });
    for (const g of grouped) {
      map.set(g.targetId, {
        rating: g._avg.rating ?? 0,
        reviewsCount: g._count.rating,
      });
    }
    return map;
  }
}
