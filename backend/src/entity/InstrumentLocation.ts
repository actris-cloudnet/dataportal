import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Site } from "./Site";
import { InstrumentInfo } from "./Instrument";

@Entity()
export class InstrumentLocation {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne((_) => InstrumentInfo)
  instrumentInfo!: InstrumentInfo;

  @ManyToOne((_) => Site, { nullable: true })
  site!: Site | null;

  @Column({ type: "text", nullable: true })
  siteName!: string | null;

  @Column({ type: "text", nullable: true })
  description!: string | null;

  @Column({ type: "date" })
  startDate!: string;

  @Column({ type: "time", nullable: true })
  startTime!: string | null;

  @Column({ type: "date", nullable: true })
  stopDate!: string | null;

  @Column({ type: "time", nullable: true })
  stopTime!: string | null;

  @Column({ type: "float", nullable: true })
  latitude!: number | null;

  @Column({ type: "float", nullable: true })
  longitude!: number | null;

  @Column({ type: "int", nullable: true })
  altitude!: number | null;
}
