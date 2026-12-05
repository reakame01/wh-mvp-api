import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import {
  ForbiddenError,
  UserEmailTakenError,
} from '../../domain/auth/auth.errors';
import { Role } from '../../domain/auth/role';
import { toPublicUser } from '../../domain/auth/user';
import {
  PASSWORD_HASHER,
  type PasswordHasherPort,
} from './ports/password-hasher.port';
import {
  USER_REPOSITORY,
  type UserRepositoryPort,
} from './ports/user.repository.port';

export type CreateUserInput = {
  actor: AuditActor;
  email: string;
  password: string;
  fullName: string;
  role: Role;
};

@Injectable()
export class CreateUserUseCase {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepositoryPort,
    @Inject(PASSWORD_HASHER)
    private readonly passwords: PasswordHasherPort,
  ) {}

  async execute(input: CreateUserInput) {
    if (input.actor.role !== Role.Admin) {
      throw new ForbiddenError('Only Admin can create users');
    }
    const email = input.email.trim().toLowerCase();
    const existing = await this.users.findByEmail(email);
    if (existing) {
      throw new UserEmailTakenError();
    }
    const passwordHash = await this.passwords.hash(input.password);
    const user = await this.users.create(
      {
        email,
        passwordHash,
        fullName: input.fullName.trim(),
        role: input.role,
      },
      input.actor,
    );
    return toPublicUser(user);
  }
}
