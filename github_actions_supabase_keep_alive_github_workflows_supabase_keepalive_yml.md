name: Supabase Free Tier Keep-Alive

on:
  schedule:
    # รันอัตโนมัติทุก 5 วัน เวลา 03:00 UTC (10:00 น. เวลาไทย) ป้องกัน Supabase หลับเมื่อไม่มีการใช้งานเกิน 7 วัน
    - cron: '0 3 */5 * *'
  workflow_dispatch:

jobs:
  ping-supabase:
    runs-on: ubuntu-latest
    steps:
      - name: Ping Supabase REST API
        run: |
          if [ -z "${{ secrets.SUPABASE_URL }}" ] || [ -z "${{ secrets.SUPABASE_ANON_KEY }}" ]; then
            echo "Error: กรุณาตั้งค่า Secrets SUPABASE_URL และ SUPABASE_ANON_KEY ใน GitHub Repository ก่อน"
            exit 1
          fi

          # ตัด / หรือ /rest/v1/ ท้าย URL อัตโนมัติ (เผื่อเผลอวางติดมา)
          CLEAN_URL=$(echo "${{ secrets.SUPABASE_URL }}" | sed -E 's#/rest/v1/?$##; s#/$##')

          # ส่งเฉพาะ header apikey เพื่อให้รองรับทั้ง Publishable key (sb_publishable_...) และ Legacy anon key
          HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
            -H "apikey: ${{ secrets.SUPABASE_ANON_KEY }}" \
            "${CLEAN_URL}/rest/v1/activities?select=id&limit=1")

          echo "Supabase Keep-Alive HTTP Status: $HTTP_STATUS"

          if [ "$HTTP_STATUS" -ne 200 ]; then
            echo "Warning: Ping failed with status $HTTP_STATUS"
            exit 1
          fi

          echo "Supabase project is awake and healthy!"