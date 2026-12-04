import { MigrationInterface, QueryRunner } from "typeorm";

export class AddInstrumentLocation1796382494036 implements MigrationInterface {
  name = "AddInstrumentLocation1796382494036";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "instrument_location" ("id" SERIAL NOT NULL, "siteName" text, "description" text, "startDate" date NOT NULL, "startTime" TIME, "stopDate" date, "stopTime" TIME, "latitude" double precision, "longitude" double precision, "altitude" integer, "instrumentInfoUuid" uuid, "siteId" character varying, CONSTRAINT "PK_2c4d06c471af6eb764831f0aa7a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "instrument_location" ADD CONSTRAINT "FK_fbdc9c281926cc1be0fc8516fc5" FOREIGN KEY ("instrumentInfoUuid") REFERENCES "instrument_info"("uuid") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "instrument_location" ADD CONSTRAINT "FK_b3f0610705b7fc5b75cf0ce5870" FOREIGN KEY ("siteId") REFERENCES "site"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "instrument_location" DROP CONSTRAINT "FK_b3f0610705b7fc5b75cf0ce5870"`);
    await queryRunner.query(`ALTER TABLE "instrument_location" DROP CONSTRAINT "FK_fbdc9c281926cc1be0fc8516fc5"`);
    await queryRunner.query(`DROP TABLE "instrument_location"`);
  }
}
